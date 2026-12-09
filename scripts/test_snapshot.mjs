#!/usr/bin/env node
// NWS snapshot Pages Function check (2026-12-09).
//
// Runs functions/api/_snapshot.js against a fake NWS, a fake clock and a
// fake Cache API. Never contacts NWS. Run after any change to functions/:
//
//   node scripts/test_snapshot.mjs
//
// Exit 1 on any failure.
import {
  serveSnapshot, buildBody, isExpired, mergeRecords, _resetForTests, DATASETS, USER_AGENT
} from '../functions/api/_snapshot.js';
// Two more copies of the module: separate per-isolate state, like two
// Workers isolates in one data centre sharing its cache.
const isoA = await import('../functions/api/_snapshot.js?isolate=a');
const isoB = await import('../functions/api/_snapshot.js?isolate=b');

let failed = 0, passed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; } else { failed++; console.error(`FAIL ${name}${detail !== undefined ? ': ' + JSON.stringify(detail) : ''}`); }
}

// ── fakes ──────────────────────────────────────────────────────
function fakeCache() {
  const m = new Map();
  return {
    m,
    async match(req) { const v = m.get(req.url); return v ? new Response(v) : undefined; },
    async put(req, resp) { m.set(req.url, await resp.text()); },
    async delete(req) { return m.delete(req.url); }
  };
}
let clock = Date.parse('2026-12-09T15:00:00Z');
const now = () => clock;
const iso = ms => new Date(ms).toISOString();

function fakeNws() {
  const s = { mode: 'ok', hits: { alerts: 0, list: 0, product: 0 }, hwoId: 'hwo-1', userAgents: new Set(), extra: [] };
  s.fetch = async (url, opts) => {
    s.userAgents.add(opts && opts.headers && opts.headers['User-Agent']);
    const u = new URL(url);
    await new Promise(r => setTimeout(r, 5));  // let concurrent callers pile up
    const json = (code, obj) => new Response(JSON.stringify(obj), { status: code });
    if (u.pathname === '/alerts/active') {
      s.hits.alerts++;
      if (s.mode === 'fail') return json(503, {});
      if (s.mode === 'throw') throw new Error('network down');
      return json(200, { updated: iso(clock - 5000), features: [
        { id: 'a1', geometry: { big: true }, properties: { senderName: 'NWS Peachtree City GA', event: 'Tornado Warning', expires: iso(clock + 600e3) } },
        { id: 'a2', geometry: null, properties: { senderName: 'NWS Tallahassee FL', event: 'Flood Watch', expires: iso(clock + 600e3) } },
        ...s.extra.map(f => f())
      ] });
    }
    if (u.pathname === '/products/types/HWO/locations/FFC') {
      s.hits.list++;
      if (s.mode === 'fail') return json(500, {});
      return json(200, { '@graph': [{ id: s.hwoId, issuanceTime: iso(clock - 3600e3) }] });
    }
    if (u.pathname.startsWith('/products/')) {
      s.hits.product++;
      return json(200, { id: s.hwoId, issuanceTime: iso(clock - 3600e3), productText: `text of ${s.hwoId}` });
    }
    return json(404, {});
  };
  return s;
}

function ctx(path) {
  const waits = [];
  return {
    request: new Request(`https://georgiaskywarn.com${path}`),
    env: { NWS_BASE: 'https://nws.test' },
    waitUntil(p) { waits.push(p); },
    waits
  };
}
async function call(dataset, nws, cache) {
  const c = ctx(`/api/${dataset}`);
  const resp = await serveSnapshot(dataset, c, { cache, fetch: nws.fetch, now });
  await Promise.all(c.waits);
  return { resp, body: await resp.json() };
}

// ── alerts ─────────────────────────────────────────────────────
{
  _resetForTests();
  const cache = fakeCache(), nws = fakeNws();
  const results = await Promise.all(Array.from({ length: 50 }, () => call('alerts', nws, cache)));
  check('cold burst makes one NWS call', nws.hits.alerts === 1, nws.hits);
  const { resp, body } = results[0];
  check('200', resp.status === 200, resp.status);
  check('no-store', resp.headers.get('Cache-Control') === 'no-store');
  check('nosniff', resp.headers.get('X-Content-Type-Options') === 'nosniff');
  check('status ok', body.status === 'ok', body.status);
  check('only Peachtree City alerts', body.data.features.length === 1 && body.data.features[0].id === 'a1', body.data.features.map(f => f.id));
  check('geometry dropped', !('geometry' in body.data.features[0]));
  check('fetchedAt and sourceUpdated present', body.fetchedAt === iso(clock) && body.sourceUpdated === iso(clock - 5000), body);
  check('user agent', [...nws.userAgents].every(ua => ua === USER_AGENT), [...nws.userAgents]);

  clock += 10e3;
  await call('alerts', nws, cache);
  check('inside fresh window: no NWS call', nws.hits.alerts === 1, nws.hits);

  clock += 25e3;  // 35s: due, copy still recent -> served at once, refreshed in background
  const swr = await call('alerts', nws, cache);
  check('stale-while-revalidate serves the copy at once', swr.body.ageSeconds === 35, swr.body.ageSeconds);
  check('and refreshes once', nws.hits.alerts === 2, nws.hits);
  const after = await call('alerts', nws, cache);
  check('next visitor gets the new copy', after.body.ageSeconds === 0, after.body.ageSeconds);

  // NWS fails: keep last good, label stale, back off
  nws.mode = 'fail';
  clock += 31e3;
  await call('alerts', nws, cache);
  const stale = await call('alerts', nws, cache);
  check('failure: one attempt', nws.hits.alerts === 3, nws.hits);
  check('failure: status stale', stale.body.status === 'stale', stale.body.status);
  check('failure: data kept', stale.body.data.features.length === 1);
  check('failure: lastError', stale.body.lastError === 'NWS HTTP 503', stale.body.lastError);
  check('failure: fetchedAt unchanged', stale.body.ageSeconds === 31, stale.body.ageSeconds);
  clock += 20e3;
  await call('alerts', nws, cache);
  check('back-off: no call 20s after first failure', nws.hits.alerts === 3, nws.hits);
  clock += 11e3;
  await call('alerts', nws, cache);
  check('back-off: call after 30s', nws.hits.alerts === 4, nws.hits);
  clock += 45e3;
  await call('alerts', nws, cache);
  check('back-off: second failure waits 60s', nws.hits.alerts === 4, nws.hits);
  clock += 16e3;
  nws.mode = 'throw';
  const old = await call('alerts', nws, cache);
  check('back-off: call after 60s', nws.hits.alerts === 5, nws.hits);
  check('very old copy waits for NWS, still stale on failure', old.body.status === 'stale' && old.body.lastError === 'network down', old.body);

  nws.mode = 'ok';
  clock += 121e3;
  const back = await call('alerts', nws, cache);
  check('recovery: ok again', back.body.status === 'ok' && back.body.ageSeconds === 0, back.body);
}

// ── expiry ─────────────────────────────────────────────────────
{
  _resetForTests();
  const cache = fakeCache(), nws = fakeNws();
  const t0 = clock;
  nws.extra = [
    () => ({ id: 'soon', properties: { senderName: 'NWS Peachtree City GA', event: 'Tornado Warning', expires: iso(t0 + 20e3) } }),
    () => ({ id: 'past', properties: { senderName: 'NWS Peachtree City GA', event: 'Wind Advisory', expires: iso(t0 - 1e3) } })
  ];
  const a = await call('alerts', nws, cache);
  check('already-expired alert from NWS removed', !a.body.data.features.some(f => f.id === 'past') && a.body.expiredRemoved === 1, a.body);
  check('live alert kept', a.body.data.features.some(f => f.id === 'soon'));
  nws.mode = 'fail';
  clock += 25e3;  // inside fresh window: served from the kept copy
  const b = await call('alerts', nws, cache);
  check('kept copy drops an alert once it expires', !b.body.data.features.some(f => f.id === 'soon') && b.body.expiredRemoved === 2, b.body);
  check('isExpired: no expires kept', !isExpired({ properties: {} }, clock));
  check('isExpired: exact time counts as expired', isExpired({ properties: { expires: iso(clock) } }, clock));
  nws.mode = 'ok';
}

// ── cold with NWS down ─────────────────────────────────────────
{
  _resetForTests();
  const cache = fakeCache(), nws = fakeNws();
  nws.mode = 'fail';
  const r = await call('alerts', nws, cache);
  check('cold + NWS down: 503', r.resp.status === 503, r.resp.status);
  check('cold + NWS down: status error, no data', r.body.status === 'error' && r.body.data === null, r.body);
  check('cold + NWS down: Retry-After', r.resp.headers.get('Retry-After') === '30');
  await call('alerts', nws, cache);
  check('cold + NWS down: back-off holds', nws.hits.alerts === 1, nws.hits);
}

// ── HWO ────────────────────────────────────────────────────────
{
  _resetForTests();
  const cache = fakeCache(), nws = fakeNws();
  const a = await call('hwo', nws, cache);
  check('hwo: list + product', nws.hits.list === 1 && nws.hits.product === 1, nws.hits);
  check('hwo: body', a.body.data.id === 'hwo-1' && a.body.data.productText === 'text of hwo-1' && a.body.sourceUpdated === a.body.data.issuanceTime, a.body);
  clock += DATASETS.hwo.fresh + 1;
  await call('hwo', nws, cache);
  check('hwo: same id, list only', nws.hits.list === 2 && nws.hits.product === 1, nws.hits);
  nws.hwoId = 'hwo-2';
  clock += DATASETS.hwo.fresh + 1;
  await call('hwo', nws, cache);
  const c = await call('hwo', nws, cache);
  check('hwo: new id fetches the product', nws.hits.product === 2 && c.body.data.id === 'hwo-2', { hits: nws.hits, id: c.body.data.id });
}

// ── another isolate holds the lock ─────────────────────────────
{
  _resetForTests();
  const cache = fakeCache(), nws = fakeNws();
  await call('alerts', nws, cache);
  _resetForTests();                  // a second isolate: shares the cache, not memory
  clock += 31e3;
  const lockKey = [...cache.m.keys()].find(k => k.includes('/record')).replace('/record', '/lock');
  cache.m.set(lockKey, String(clock + 10e3));
  const r = await call('alerts', nws, cache);
  check('locked: no second NWS call', nws.hits.alerts === 1, nws.hits);
  check('locked: serves the shared copy', r.body.status === 'ok' && r.body.ageSeconds === 31, r.body);
}

// ── slow NWS with an old copy: the visitor isn't held up ──────
{
  _resetForTests();
  const cache = fakeCache(), nws = fakeNws();
  await call('alerts', nws, cache);
  clock += DATASETS.alerts.blockAfter + 1;      // past blockAfter: would wait
  const slowFetch = (url, opts) => new Promise(resolve => setTimeout(() => resolve(nws.fetch(url, opts)), 200));
  const c = ctx('/api/alerts');
  const started = Date.now();
  const resp = await serveSnapshot('alerts', c, { cache, fetch: slowFetch, now, waitBudgetMs: 40 });
  const took = Date.now() - started;
  const body = await resp.json();
  check('slow NWS: answered within the wait budget', took < 150, took);
  check('slow NWS: serves the old copy', body.status === 'ok' && body.ageSeconds === Math.round((DATASETS.alerts.blockAfter + 1) / 1000), body.ageSeconds);
  check('slow NWS: refresh continues in the background', c.waits.length === 1);
  await Promise.all(c.waits);
  const next = await call('alerts', nws, cache);
  check('slow NWS: next visitor gets the refreshed copy', next.body.ageSeconds === 0 && nws.hits.alerts === 2, { age: next.body.ageSeconds, hits: nws.hits });
}

// ── two isolates, cold, at once: one NWS call ──────────────────
{
  isoA._resetForTests(); isoB._resetForTests();
  const cache = fakeCache(), nws = fakeNws();
  const run = (mod) => { const c = ctx('/api/alerts'); return mod.serveSnapshot('alerts', c, { cache, fetch: nws.fetch, now }).then(r => r.json()); };
  const [a, b] = await Promise.all([run(isoA), run(isoB)]);
  check('two cold isolates: one NWS call', nws.hits.alerts === 1, nws.hits);
  check('two cold isolates: both answer with data', a.status === 'ok' && b.status === 'ok' && a.data.features.length === 1 && b.data.features.length === 1, { a: a.status, b: b.status });
  // and both due at once, warm: still one call
  clock += 31e3;
  await Promise.all([run(isoA), run(isoB), run(isoA), run(isoB)]);
  await new Promise(r => setTimeout(r, 120));
  check('two warm isolates: one refresh', nws.hits.alerts === 2, nws.hits);
}

// ── records never move backwards ───────────────────────────────
{
  const good = { dataset: 'alerts', data: { features: ['new'] }, fetchedAt: 2000, lastAttemptAt: 2000, lastError: null };
  const lateFailure = { dataset: 'alerts', data: { features: ['old'] }, fetchedAt: 1000, lastAttemptAt: 2500, lastError: 'NWS HTTP 503', failingSince: 2500 };
  const m1 = mergeRecords(good, lateFailure, 'alerts');
  check('merge: a later failure keeps the newer data', m1.data.features[0] === 'new' && m1.fetchedAt === 2000 && m1.lastError === 'NWS HTTP 503', m1);
  const slowOldSuccess = { dataset: 'alerts', data: { features: ['older'] }, fetchedAt: 1500, lastAttemptAt: 1500, lastError: null };
  const m2 = mergeRecords(good, slowOldSuccess, 'alerts');
  check('merge: an out-of-order older success is ignored', m2.data.features[0] === 'new' && m2.lastAttemptAt === 2000, m2);
  const hwoNew = { dataset: 'hwo', data: { id: 'n' }, sourceUpdated: '2026-12-09T12:00:00Z', fetchedAt: 1000, lastAttemptAt: 1000 };
  const hwoLagging = { dataset: 'hwo', data: { id: 'o' }, sourceUpdated: '2026-12-09T06:00:00Z', fetchedAt: 3000, lastAttemptAt: 3000 };
  check('merge: HWO never goes back to an older outlook', mergeRecords(hwoNew, hwoLagging, 'hwo').data.id === 'n');

  // end to end: an older record written to the cache after a newer one
  _resetForTests();
  const cache = fakeCache(), nws = fakeNws();
  await call('alerts', nws, cache);
  const key = [...cache.m.keys()].find(k => k.includes('/record'));
  const current = JSON.parse(cache.m.get(key));
  cache.m.set(key, JSON.stringify({ ...current, data: { features: [] }, fetchedAt: current.fetchedAt - 60e3, lastAttemptAt: current.lastAttemptAt - 60e3 }));
  const r = await call('alerts', nws, cache);
  check('older record in the cache does not replace this isolate\'s newer one', r.body.data.features.length === 1 && r.body.ageSeconds === 0, r.body);
}

// ── maximum stale age ──────────────────────────────────────────
{
  _resetForTests();
  const cache = fakeCache(), nws = fakeNws();
  await call('alerts', nws, cache);
  nws.mode = 'fail';
  clock += 4 * 60e3;
  const at4 = await call('alerts', nws, cache);
  check('alerts 4 min old, NWS failing: 200 stale', at4.resp.status === 200 && at4.body.status === 'stale' && at4.body.failingForSeconds === 0, at4.body);
  clock += 2 * 60e3;
  const at6 = await call('alerts', nws, cache);
  check('alerts 6 min old: 503 unavailable', at6.resp.status === 503 && at6.body.status === 'error' && at6.body.data === null, at6.resp.status);
  check('alerts 6 min old: says when the last good copy was', at6.body.lastGoodAt === iso(clock - 6 * 60e3), at6.body.lastGoodAt);
  check('alerts 6 min old: failingForSeconds', at6.body.failingForSeconds >= 120, at6.body.failingForSeconds);
  const ra = Number(at6.resp.headers.get('Retry-After'));
  check('alerts 6 min old: Retry-After 5-120', ra >= 5 && ra <= 120, ra);
  nws.mode = 'ok';

  _resetForTests();
  const c2 = fakeCache(), n2 = fakeNws();
  await call('hwo', n2, c2);
  n2.mode = 'fail';
  clock += 30 * 60e3;
  const h30 = await call('hwo', n2, c2);
  check('HWO 30 min old: still served, stale', h30.resp.status === 200 && h30.body.status === 'stale', h30.resp.status);
  clock += 31 * 60e3;
  const h61 = await call('hwo', n2, c2);
  check('HWO 61 min old: 503', h61.resp.status === 503, h61.resp.status);
}

// ── malformed or oversized NWS replies are failures ────────────
{
  _resetForTests();
  const cache = fakeCache();
  const bad = body => async () => new Response(body, { status: 200 });
  let r = await serveSnapshot('alerts', ctx('/api/alerts'), { cache, fetch: bad('{"features":[null]}'), now });
  check('malformed alert: no data served', r.status === 503);
  _resetForTests();
  r = await serveSnapshot('alerts', ctx('/api/alerts'), { cache: fakeCache(), fetch: bad('<html>'), now });
  check('HTML from NWS: no data served', r.status === 503 && (await r.json()).lastError === 'NWS reply was not JSON');
  _resetForTests();
  r = await serveSnapshot('alerts', ctx('/api/alerts'), { cache: fakeCache(), fetch: bad('{"features":[]}'.padEnd(6 * 1024 * 1024, ' ')), now });
  check('oversized reply: refused', r.status === 503 && (await r.json()).lastError === 'NWS reply too large');
  _resetForTests();
  r = await serveSnapshot('hwo', ctx('/api/hwo'), { cache: fakeCache(), fetch: async (u) => new Response(u.includes('locations') ? '{"@graph":[{"id":"x"}]}' : '{"productText":"  "}'), now });
  check('empty HWO text: refused', r.status === 503);
}

// ── a fault in the function itself is a 500, not "NWS failing" ──
{
  _resetForTests();
  let first = true;
  const badNow = () => { if (first) { first = false; throw new Error('boom'); } return clock; };
  const r = await serveSnapshot('alerts', ctx('/api/alerts'), { cache: fakeCache(), fetch: fakeNws().fetch, now: badNow });
  const b = await r.json();
  check('function fault: 500', r.status === 500 && b.status === 'fault' && b.data === null, { s: r.status, b });
}

// ── buildBody on a record without data errors cleanly ──────────
check('buildBody alerts with no features', buildBody({ dataset: 'alerts', data: {}, fetchedAt: clock, lastAttemptAt: clock }, clock).status === 'ok');

console.log(failed ? `${failed} FAILED, ${passed} passed` : `ALL ${passed} PASSED`);
process.exit(failed ? 1 : 0);
