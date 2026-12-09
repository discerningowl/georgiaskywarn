/**
 * ──────────────────────────────────────────────────────────────
 * File:   functions/api/_snapshot.js
 * Purpose: Shared NWS weather snapshots for the home page (2026-12-09).
 *
 * Browsers used to call api.weather.gov themselves: three requests per cold
 * visit, then alerts every minute and the HWO every two minutes per visible
 * tab, so 1,000 visitors meant thousands of NWS calls a minute. Now they ask
 * this Pages Function (/api/alerts, /api/hwo), and it asks NWS at most once
 * per refresh window, however many visitors there are.
 *
 * How the calls are shared:
 *   - The snapshot is kept in Cloudflare's Cache API, which is per data
 *     centre. Every visitor routed through one data centre shares one copy,
 *     so NWS sees about 3 calls a minute from each data centre serving
 *     visitors (alerts every 30s, the HWO list every 60s, the HWO text only
 *     when a new outlook is issued), not one per visitor.
 *   - Inside one isolate, a refresh already running is joined, never repeated.
 *   - Across isolates, a short lock entry in the same cache tells the others
 *     a refresh is under way; they keep serving the copy they have.
 *   - A visitor never waits for NWS while the copy is reasonably recent
 *     (stale-while-revalidate). An older copy waits up to 3s for NWS, then
 *     is served anyway; only a cold start waits for the full NWS answer.
 *
 * When NWS fails, the last good copy is kept and served with status "stale",
 * its NWS source time and our fetch time, and NWS is asked again on an
 * exponential back-off. With nothing at all to serve, the answer is a 503
 * JSON body, and the page falls back to its own handling (js/nws-api.js).
 *
 * Alerts past their `expires` time are removed every time a snapshot is
 * served, not only when it is fetched, so a kept copy can never show one.
 *
 * Files whose names start with "_" are not routes; this one is imported by
 * functions/api/alerts.js and functions/api/hwo.js.
 * ──────────────────────────────────────────────────────────────
 */

export const NWS_DEFAULT_BASE = 'https://api.weather.gov';
// The same identifying string the site has always sent NWS (js/core.js).
export const USER_AGENT = 'GeorgiaSKYWARN-Site (kq4jp@pm.me)';
export const SCHEMA = 1;

const OFFICE = 'FFC';
const OFFICE_SENDER = 'NWS Peachtree City';
// The browser gives up on us after 12s (NWS_API.SNAPSHOT_TIMEOUT); stay
// well inside that, so a slow NWS never looks like a broken snapshot.
const UPSTREAM_TIMEOUT_MS = 6000;
// A visitor with an old copy waits at most this long for NWS, then gets the
// copy and the refresh carries on in the background.
const WAIT_BUDGET_MS = 3000;
const LOCK_MS = 15000;
// After claiming the lock, wait this long and read it back: if another
// isolate's claim landed after ours, it won and we stand down.
const LOCK_SETTLE_MS = 60;
// A request that lost the lock with nothing to serve polls for the
// winner's record this long (a little past the winner's NWS timeout).
const COLD_WAIT_MS = UPSTREAM_TIMEOUT_MS + 1000;
const COLD_POLL_MS = 150;
// Bigger replies than this are refused (the GA alert list is ~100-500 KB
// during an outbreak; an HWO is ~10 KB).
const MAX_UPSTREAM_BYTES = 5 * 1024 * 1024;

const SEC = 1000;
const MIN = 60 * SEC;

/**
 * fresh:       ask NWS again once the last attempt is this old
 * blockAfter:  a copy older than this makes the visitor wait for NWS (up to
 *              WAIT_BUDGET_MS) instead of getting the old copy at once.
 *              With the page's own interval on top, this sets the oldest
 *              data a visitor can see: alerts about 45s + 60s.
 * maxBackoff:  longest wait between NWS attempts while NWS is failing
 * maxStale:    the oldest copy ever served. Past it the answer is a 503
 *              "unavailable", and the page says so instead of showing it.
 *              Alerts: 5 minutes; new warnings are issued minute to
 *              minute, so an older list can't be presented as the current
 *              one. HWO: 60 minutes; FFC issues it a few times a day (and
 *              updates it when activation becomes likely), so an hour-old
 *              copy is almost always still the current outlook, but beyond
 *              that a mid-day update could have been missed.
 * keep:        how long the record stays in the cache (it also carries the
 *              HWO id, so the text isn't fetched again)
 * dataOrder:   how two copies are ranked, newest first (see mergeRecords)
 */
export const DATASETS = {
  alerts: { fresh: 30 * SEC, blockAfter: 45 * SEC, maxBackoff: 2 * MIN, maxStale: 5 * MIN,  keep: 6 * 60 * MIN,      build: buildAlerts, dataOrder: 'fetchedAt' },
  hwo:    { fresh: 60 * SEC, blockAfter: 90 * SEC, maxBackoff: 4 * MIN, maxStale: 60 * MIN, keep: 7 * 24 * 60 * MIN, build: buildHwo,    dataOrder: 'source' }
};

// Per-isolate state: the newest record seen, and any refresh in progress.
const memory = new Map();
const inflight = new Map();

/** Test hook: forget per-isolate state. */
export function _resetForTests() {
  memory.clear();
  inflight.clear();
}

// ────────────────────────────────────────────────────────────────
// Upstream (NWS)
// ────────────────────────────────────────────────────────────────

async function nwsJSON(fetchFn, url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const resp = await fetchFn(url, {
      signal: controller.signal,
      // NWS's default formats, as the browser code always asked for them
      headers: { 'User-Agent': USER_AGENT }
    });
    if (!resp.ok) throw new Error(`NWS HTTP ${resp.status}`);
    const declared = Number(resp.headers && resp.headers.get && resp.headers.get('Content-Length'));
    if (declared > MAX_UPSTREAM_BYTES) throw new Error('NWS reply too large');
    // Read the body inside the timeout too: a reply that stalls mid-body
    // must time out like one that never starts.
    const text = await resp.text();
    if (text.length > MAX_UPSTREAM_BYTES) throw new Error('NWS reply too large');
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error('NWS reply was not JSON');
    }
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('NWS timed out');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Georgia alerts from NWS Peachtree City, without the map polygons. */
async function buildAlerts(base, prev, fetchFn) {
  const json = await nwsJSON(fetchFn, `${base}/alerts/active?area=GA`);
  if (!json || !Array.isArray(json.features)) throw new Error('NWS alerts reply had no feature list');
  if (json.features.some(f => !f || typeof f !== 'object' || !f.properties || typeof f.properties !== 'object')) {
    throw new Error('NWS alerts reply had a malformed alert');
  }
  const features = json.features
    .filter(f => String(f.properties.senderName || '').includes(OFFICE_SENDER))
    .map(f => ({ id: f.id || f.properties.id, type: 'Feature', properties: f.properties }));
  return { data: { features }, sourceUpdated: json.updated || null };
}

/**
 * Latest Hazardous Weather Outlook for FFC. The product list is checked each
 * window; the text is fetched only when the newest id changes, since a
 * product never changes once issued.
 */
async function buildHwo(base, prev, fetchFn) {
  const list = await nwsJSON(fetchFn, `${base}/products/types/HWO/locations/${OFFICE}`);
  const latest = list && Array.isArray(list['@graph']) ? list['@graph'][0] : null;
  if (!latest || !latest.id) throw new Error('NWS listed no HWO for FFC');
  if (typeof latest.id !== 'string') throw new Error('NWS HWO list was malformed');
  if (prev && prev.data && prev.data.id === latest.id && prev.data.productText) {
    return { data: prev.data, sourceUpdated: prev.data.issuanceTime || null };
  }
  const product = await nwsJSON(fetchFn, `${base}/products/${encodeURIComponent(latest.id)}`);
  if (!product || typeof product.productText !== 'string' || !product.productText.trim()) throw new Error('NWS HWO had no text');
  const data = { id: product.id || latest.id, issuanceTime: product.issuanceTime || latest.issuanceTime || null, productText: product.productText };
  return { data, sourceUpdated: data.issuanceTime };
}

// ────────────────────────────────────────────────────────────────
// Expiry
// ────────────────────────────────────────────────────────────────

/**
 * An alert is hidden once its `expires` time has passed. `ends` (when the
 * weather itself is expected to end) is not used: NWS keeps such an alert
 * active until the message expires or is updated, and so do we. An alert
 * with no readable `expires` is kept (NWS listed it as active).
 */
export function isExpired(feature, nowMs) {
  const t = Date.parse(feature && feature.properties && feature.properties.expires);
  return Number.isFinite(t) && t <= nowMs;
}

// ────────────────────────────────────────────────────────────────
// Cache API storage (per data centre)
// ────────────────────────────────────────────────────────────────

function keyFor(origin, dataset, part) {
  return new Request(`${origin}/__snapshot/${dataset}/${part}?schema=${SCHEMA}`);
}

async function readRecord(cache, origin, dataset) {
  if (!cache) return null;
  try {
    const hit = await cache.match(keyFor(origin, dataset, 'record'));
    return hit ? await hit.json() : null;
  } catch (e) {
    return null;
  }
}

/**
 * Combine two records for the same dataset so that nothing ever moves
 * backwards, whichever isolate writes last:
 *   - the data comes from the newer copy. Alerts are ranked by our fetch
 *     time (NWS's `updated` can go back when the newest alert is removed);
 *     the HWO by its issuance time, then fetch time, so a lagging NWS node
 *     can't bring back an older outlook.
 *   - the attempt bookkeeping (last error, back-off) comes from the later
 *     attempt.
 */
export function mergeRecords(a, b, dataset) {
  if (!a) return b || null;
  if (!b) return a;
  const order = (DATASETS[dataset] || {}).dataOrder;
  const rank = r => {
    if (!r || !r.data) return [-1, -1];
    const src = order === 'source' ? (Date.parse(r.sourceUpdated) || 0) : 0;
    return [src, r.fetchedAt || 0];
  };
  const [as, af] = rank(a), [bs, bf] = rank(b);
  const dataFrom = (bs > as || (bs === as && bf > af)) ? b : a;
  const attemptFrom = (b.lastAttemptAt || 0) > (a.lastAttemptAt || 0) ? b : a;
  return {
    ...attemptFrom,
    data: dataFrom.data,
    sourceUpdated: dataFrom.sourceUpdated,
    fetchedAt: dataFrom.fetchedAt
  };
}

/** Merge with what is in the cache now, then write; returns the merged record. */
async function writeRecord(cache, origin, dataset, rec, keepMs) {
  if (!cache) return rec;
  const merged = mergeRecords(await readRecord(cache, origin, dataset), rec, dataset);
  try {
    await cache.put(keyFor(origin, dataset, 'record'), new Response(JSON.stringify(merged), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${Math.floor(keepMs / 1000)}` }
    }));
  } catch (e) { /* the per-isolate copy still serves */ }
  return merged;
}

async function readLock(cache, origin, dataset) {
  if (!cache) return null;
  try {
    const hit = await cache.match(keyFor(origin, dataset, 'lock'));
    if (!hit) return null;
    const [until, token] = (await hit.text()).split(' ');
    return { until: Number(until), token };
  } catch (e) {
    return null;
  }
}

/**
 * Try to become the one isolate that asks NWS. The Cache API has no
 * compare-and-set, so: skip if someone holds a live lock, else write ours,
 * wait a moment and read it back; a claim that landed after ours wins.
 * Two isolates can still both win in a narrow window; that costs one extra
 * NWS call. Their record writes are read-merge-write, also without
 * compare-and-set, so two writes at the same moment can briefly leave the
 * older record in the shared cache. What holds regardless: an isolate's own
 * copy never moves back (mergeRecords on every read and write), the next
 * write merges the newer data back in, and a page never takes an older copy
 * than it has (isOlderResult in js/nws-api.js).
 */
async function claimLock(cache, origin, dataset, nowMs, sleep) {
  if (!cache) return true;
  const held = await readLock(cache, origin, dataset);
  if (held && held.until > nowMs) return false;
  const token = Math.random().toString(36).slice(2);
  try {
    await cache.put(keyFor(origin, dataset, 'lock'), new Response(`${nowMs + LOCK_MS} ${token}`, {
      headers: { 'Cache-Control': `max-age=${Math.ceil(LOCK_MS / 1000)}` }
    }));
  } catch (e) {
    return true;   // can't coordinate: ask anyway
  }
  await sleep(LOCK_SETTLE_MS);
  const now = await readLock(cache, origin, dataset);
  return !now || now.token === token;
}

async function clearLock(cache, origin, dataset) {
  if (!cache) return;
  try { await cache.delete(keyFor(origin, dataset, 'lock')); } catch (e) { /* expires anyway */ }
}

const realSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ────────────────────────────────────────────────────────────────
// Refresh
// ────────────────────────────────────────────────────────────────

async function refresh(dataset, cfg, deps, prev) {
  const { cache, origin, base, fetchFn, now } = deps;
  const startedAt = now();
  let rec;
  try {
    const built = await cfg.build(base, prev, fetchFn);
    rec = {
      schema: SCHEMA,
      dataset,
      data: built.data,
      sourceUpdated: built.sourceUpdated,
      fetchedAt: startedAt,
      lastAttemptAt: startedAt,
      lastError: null,
      failures: 0,
      failingSince: 0,
      nextAttemptAt: 0
    };
  } catch (err) {
    const failures = ((prev && prev.failures) || 0) + 1;
    // 30s, 60s, 120s ... for alerts; 60s, 120s, 240s for the HWO.
    const wait = Math.min(cfg.fresh * Math.pow(2, failures - 1), cfg.maxBackoff);
    rec = {
      schema: SCHEMA,
      dataset,
      data: prev ? prev.data : null,
      sourceUpdated: prev ? prev.sourceUpdated : null,
      fetchedAt: prev ? prev.fetchedAt : 0,
      lastAttemptAt: startedAt,
      lastError: String((err && err.message) || 'NWS request failed').slice(0, 120),
      failures,
      failingSince: (prev && prev.failingSince) || startedAt,
      nextAttemptAt: startedAt + wait
    };
  }
  rec = mergeRecords(memory.get(dataset), rec, dataset);
  rec = await writeRecord(cache, origin, dataset, rec, cfg.keep);
  memory.set(dataset, rec);
  await clearLock(cache, origin, dataset);
  return rec;
}

function isDue(rec, cfg, nowMs) {
  if (!rec) return true;
  if (rec.nextAttemptAt && nowMs < rec.nextAttemptAt) return false;
  return nowMs - (rec.lastAttemptAt || 0) >= cfg.fresh;
}

/**
 * Get the current record for a dataset, refreshing from NWS when due.
 * @returns {Promise<object|null>}
 */
export async function getRecord(dataset, deps) {
  const cfg = DATASETS[dataset];
  const { cache, origin, now, waitUntil } = deps;
  const sleep = deps.sleep || realSleep;
  let rec = mergeRecords(memory.get(dataset), await readRecord(cache, origin, dataset), dataset);
  if (rec) memory.set(dataset, rec);

  const t = now();
  if (!isDue(rec, cfg, t)) return rec;

  // Check and claim in the same tick (no await in between), so concurrent
  // requests in this isolate always join one refresh.
  let job = inflight.get(dataset);
  if (!job) {
    const prev = rec;
    job = (async () => {
      if (await claimLock(cache, origin, dataset, t, sleep)) {
        return refresh(dataset, cfg, deps, prev);
      }
      // Another isolate in this data centre is asking NWS. With a copy,
      // keep serving it (null = "no refresh made here"). Cold, wait for
      // the winner's record rather than asking NWS too.
      if (prev && prev.data) return null;
      const deadline = Date.now() + COLD_WAIT_MS;   // real time, even under a test clock
      while (Date.now() < deadline) {
        await sleep(COLD_POLL_MS);
        const theirs = await readRecord(cache, origin, dataset);
        if (theirs && (theirs.lastAttemptAt || 0) >= t) {
          const merged = mergeRecords(memory.get(dataset), theirs, dataset);
          memory.set(dataset, merged);
          return merged;
        }
      }
      return refresh(dataset, cfg, deps, prev);   // the winner never wrote
    })().finally(() => inflight.delete(dataset));
    inflight.set(dataset, job);
  }

  const age = rec && rec.data ? t - rec.fetchedAt : Infinity;
  if (age < cfg.blockAfter) {
    if (waitUntil) waitUntil(job.catch(() => {}));
    return rec;
  }
  // Nothing to serve, or a copy too old to serve: wait for the answer
  // (bounded by NWS's own timeout).
  if (age > cfg.maxStale) return (await job) || rec;
  // An old copy: wait a little for NWS, then serve the copy and let the
  // refresh finish in the background.
  let timer;
  const budget = new Promise(resolve => { timer = setTimeout(() => resolve(null), deps.waitBudgetMs ?? WAIT_BUDGET_MS); });
  const fresh = await Promise.race([job, budget]);
  clearTimeout(timer);
  if (!fresh && waitUntil) waitUntil(job.catch(() => {}));
  return fresh || rec;
}

// ────────────────────────────────────────────────────────────────
// HTTP
// ────────────────────────────────────────────────────────────────

const iso = ms => (ms ? new Date(ms).toISOString() : null);

/** The JSON body a browser receives; expired alerts are dropped here. */
export function buildBody(rec, nowMs) {
  let data = rec.data;
  let expiredRemoved = 0;
  if (rec.dataset === 'alerts' && data && Array.isArray(data.features)) {
    const live = data.features.filter(f => !isExpired(f, nowMs));
    expiredRemoved = data.features.length - live.length;
    data = { ...data, features: live };
  }
  return {
    schema: SCHEMA,
    dataset: rec.dataset,
    status: rec.lastError ? 'stale' : 'ok',
    fetchedAt: iso(rec.fetchedAt),             // when we last got a good answer from NWS
    sourceUpdated: rec.sourceUpdated || null,  // NWS's own time for that answer
    servedAt: iso(nowMs),
    ageSeconds: Math.max(0, Math.round((nowMs - rec.fetchedAt) / 1000)),
    lastAttemptAt: iso(rec.lastAttemptAt),
    lastError: rec.lastError || null,
    failingForSeconds: failingFor(rec, nowMs),
    expiredRemoved,
    data
  };
}

/** How long NWS has been failing for us, in seconds (0 when it isn't). */
function failingFor(rec, nowMs) {
  if (!rec || !rec.lastError || !rec.failingSince) return 0;
  return Math.max(0, Math.round((nowMs - rec.failingSince) / 1000));
}

function jsonResponse(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      // Never reuse a copy: servedAt and ageSeconds must describe this
      // answer, or a browser would think an old copy is fresh. The body is
      // small, so there is no ETag/304 either.
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extra
    }
  });
}

/**
 * Pages Function entry shared by /api/alerts and /api/hwo.
 * `env.NWS_BASE` points at a mock NWS for local testing only; production
 * leaves it unset.
 */
export async function serveSnapshot(dataset, context, overrides = {}) {
  const { request, env = {}, waitUntil } = context;
  const deps = {
    cache: overrides.cache !== undefined ? overrides.cache : (typeof caches !== 'undefined' ? caches.default : null),
    origin: new URL(request.url).origin,
    base: (env.NWS_BASE || NWS_DEFAULT_BASE).replace(/\/+$/, ''),
    fetchFn: overrides.fetch || fetch,
    now: overrides.now || Date.now,
    waitBudgetMs: overrides.waitBudgetMs,
    sleep: overrides.sleep,
    waitUntil: waitUntil ? waitUntil.bind(context) : null
  };

  let rec;
  try {
    rec = await getRecord(dataset, deps);
  } catch (err) {
    // A fault in this code, not NWS: answer 500 so pages treat the
    // snapshot as unavailable and their normal (gated) fallback applies.
    // A 503 "error" would read as "NWS failing" and hold them off.
    return jsonResponse(500, { schema: SCHEMA, dataset, status: 'fault', lastError: 'Snapshot function failed', data: null });
  }

  const nowMs = deps.now();
  const cfg = DATASETS[dataset];
  const tooOld = rec && rec.data && nowMs - rec.fetchedAt > cfg.maxStale;
  if (!rec || !rec.data || tooOld) {
    // Unavailable. Retry-After tells pages when we will next ask NWS.
    const retryIn = rec && rec.nextAttemptAt ? Math.ceil((rec.nextAttemptAt - nowMs) / 1000) : 0;
    return jsonResponse(503, {
      schema: SCHEMA,
      dataset,
      status: 'error',
      servedAt: iso(nowMs),
      lastGoodAt: iso(rec && rec.data ? rec.fetchedAt : 0),
      lastAttemptAt: iso(rec && rec.lastAttemptAt),
      lastError: tooOld && !(rec && rec.lastError) ? 'Copy too old' : ((rec && rec.lastError) || 'No NWS data available yet'),
      failingForSeconds: failingFor(rec, nowMs),
      data: null
    }, { 'Retry-After': String(Math.min(120, Math.max(5, retryIn))) });
  }

  return jsonResponse(200, buildBody(rec, nowMs));
}
