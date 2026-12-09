#!/usr/bin/env node
// Home page snapshot client check (2026-12-09).
//
// Runs js/core.js and js/nws-api.js in a stub page (fake DOM, clock, timers
// and fetch) and checks how the page reads /api/alerts and /api/hwo:
// when it falls back to NWS directly and how it spreads those requests out,
// its back-off, that it never moves to older data, that expired alerts and
// stale data are redrawn on time (also after a hidden tab is shown), and
// that it never says "no active alerts" on data that isn't fresh.
// Never contacts NWS. Run after any change to the refresh code:
//
//   node scripts/test_snapshot_client.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

// ── fake clock and timers ──────────────────────────────────────
let clock = Date.parse('2026-12-09T15:00:00Z');
class FakeDate extends Date {
  constructor(...a) { if (a.length) super(...a); else super(clock); }
  static now() { return clock; }
}
const timers = new Map();
let timerSeq = 0;
const fakeSetTimeout = (fn, delay) => { const id = ++timerSeq; timers.set(id, { fn, delay, at: clock + (delay || 0) }); return id; };
const fakeClearTimeout = id => { timers.delete(id); };

// ── fake fetch ─────────────────────────────────────────────────
const calls = [];
let routes = {};
async function fakeFetch(url, opts = {}) {
  calls.push(url);
  const route = Object.keys(routes).find(k => url.includes(k));
  const r = route ? routes[route] : { status: 404, text: '<html>not found</html>' };
  if (r.throws) throw new Error('network down');
  if (r.stallBody) {
    // headers arrive, the body never does (until the abort signal fires)
    return {
      status: 200,
      headers: new Headers(),
      text: () => new Promise((resolve, reject) => {
        opts.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
      })
    };
  }
  const body = r.text !== undefined ? r.text : JSON.stringify(typeof r.json === 'function' ? r.json() : r.json);
  return new Response(body, { status: r.status || 200, headers: r.headers || {} });
}

// ── fake DOM ───────────────────────────────────────────────────
function makeEl(id) {
  const classes = new Set();
  return {
    id, innerHTML: '', textContent: '', style: {}, attrs: {}, dataset: {},
    get className() { return [...classes].join(' '); },
    set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach(c => classes.add(c)); },
    classList: {
      add: (...c) => c.forEach(x => classes.add(x)),
      remove: (...c) => c.forEach(x => classes.delete(x)),
      toggle: (c, on) => { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); },
      contains: c => classes.has(c)
    },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener() {},
    insertAdjacentHTML(pos, html) { this.innerHTML = html + this.innerHTML; },
    querySelectorAll: () => [],
    querySelector: () => null
  };
}
const ids = ['alerts-container', 'alerts-loading', 'alert-last-update', 'dashboard-last-update',
  'activation-container', 'activation-header', 'alertModal', 'weather-data-status'];
const els = Object.fromEntries(ids.map(id => [id, makeEl(id)]));
const alertHeader = makeEl('alert-header');
alertHeader.className = 'card-header';
const document = {
  readyState: 'complete', hidden: false, body: { style: {} },
  getElementById: id => els[id] || null,   // no outlookModal: the dashboard doesn't auto-start
  addEventListener() {},
  querySelector: sel => (sel === '#active-alerts .card-header' ? alertHeader : null),
  querySelectorAll: () => [],
  createElement: () => ({ set textContent(v) { this.innerHTML = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); } })
};

const store = new Map();
const window = { addEventListener() {} };
const sandbox = {
  window, document, fetch: fakeFetch, Response, Headers, AbortController, Date: FakeDate, Math, JSON, Number, Promise,
  console: { log() {}, warn() {}, error() {} },
  localStorage: {
    getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k), key: i => [...store.keys()][i], get length() { return store.size; }
  },
  setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout, setInterval() {}, clearInterval() {}
};
window.localStorage = sandbox.localStorage;
window.document = document;
vm.createContext(sandbox);
for (const f of ['js/core.js', 'js/nws-api.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), sandbox, { filename: f });
}
const API = window.NWSAPI;
const T = API._test;
const CFG = window.CONFIG.NWS_API;

let failed = 0, passed = 0;
function check(name, cond, detail) {
  if (cond) passed++; else { failed++; console.error(`FAIL ${name}${detail !== undefined ? ': ' + JSON.stringify(detail) : ''}`); }
}
const iso = ms => new Date(ms).toISOString();
const MIN = 60e3;
const snap = (dataset, status, ageSeconds, data, failingForSeconds = 0) => ({ json: () => ({
  schema: 1, dataset, status, ageSeconds, failingForSeconds, servedAt: iso(clock), fetchedAt: iso(clock - ageSeconds * 1000), data
}) });
const alert = (id, event, expiresMs) => ({ id, properties: { id, senderName: 'NWS Peachtree City GA', event, headline: `HEAD-${id}`, areaDesc: 'Fayette', expires: iso(expiresMs) } });
const sleeps = [];
const opts = { sleep: async ms => { sleeps.push(ms); }, rand: () => 0.5 };
const resetFeed = feed => Object.assign(feed, { snapshotMisses: 0, directFailures: 0, nextDirectAt: 0, retryAfterUntil: 0 });
const fire = id => { const t = timers.get(id); timers.delete(id); t.fn(); };

(async () => {
  const fa = T.feeds.alerts, fh = T.feeds.hwo;
  fa.nextDueAt = fh.nextDueAt = Infinity;   // keep refreshIfDue from starting refresh chains

  // ── nothing loaded, NWS failing for us: "unavailable", never green ──
  routes = { '/api/alerts': { status: 503, json: { schema: 1, dataset: 'alerts', status: 'error', failingForSeconds: 5, data: null } } };
  const okLoad = await T.loadAlerts(true);
  check('cold, no data: load fails', okLoad === false);
  check('cold, no data: says unavailable, links NWS', /unavailable/.test(els['alerts-container'].innerHTML) && /alerts\.weather\.gov/.test(els['alerts-container'].innerHTML));
  check('cold, no data: header not green', !/card-header--/.test(alertHeader.className), alertHeader.className);
  check('cold, no data: no direct NWS request', calls.every(u => !u.includes('weather.gov')), calls);
  resetFeed(fa);

  // ── back-off and jitter ───────────────────────────────────────
  check('jitter low end', T.jittered(MIN, () => 0) === Math.round(MIN * (1 - CFG.JITTER)));
  check('jitter high end', T.jittered(MIN, () => 1) === Math.round(MIN * (1 + CFG.JITTER)));
  check('no failures: the interval', T.nextDelay(MIN, 0, 4 * MIN, () => 0.5) === MIN);
  check('2 failures: double', T.nextDelay(MIN, 2, 4 * MIN, () => 0.5) === 2 * MIN);
  check('capped', T.nextDelay(MIN, 9, 4 * MIN, () => 0.5) === 4 * MIN);
  const spread = new Set(Array.from({ length: 50 }, () => T.nextDelay(MIN, 0, 4 * MIN)));
  check('real jitter spreads pages out', spread.size > 40, spread.size);

  // ── when to fall back to NWS ──────────────────────────────────
  const ok = { kind: 'snapshot', body: { status: 'ok' }, failingForMs: 0 };
  const staleShort = { kind: 'snapshot', body: { status: 'stale' }, failingForMs: 5 * MIN };
  const staleLong = { kind: 'snapshot', body: { status: 'stale' }, failingForMs: 11 * MIN };
  const upShort = { kind: 'upstream', failingForMs: 0 };
  const upLong = { kind: 'upstream', failingForMs: 11 * MIN };
  const down = { kind: 'unavailable' };
  check('snapshot ok: never', !T.shouldFallBack(ok, false, 0));
  check('NWS failing 5 min: never', !T.shouldFallBack(staleShort, false, 0));
  check('NWS failing 11 min: yes', T.shouldFallBack(staleLong, true, 0));
  check('503 from us (NWS just failed), nothing on screen: no', !T.shouldFallBack(upShort, false, 0));
  check('503 from us, NWS failing 11 min: yes', T.shouldFallBack(upLong, false, 0));
  check('endpoint down, nothing on screen: yes', T.shouldFallBack(down, false, 1));
  check('endpoint down, data on screen, first miss: no', !T.shouldFallBack(down, true, 1));
  check('endpoint down, second miss: yes', T.shouldFallBack(down, true, 2));

  // ── herd control: jitter and Retry-After ──────────────────────
  check('cold fallback waits up to 10s', T.fallbackDelay(down, false, () => 1) === CFG.FALLBACK_COLD_MAX_DELAY && T.fallbackDelay(down, false, () => 0) === 0);
  check('warm fallback waits up to 30s', T.fallbackDelay(down, true, () => 1) === CFG.FALLBACK_MAX_DELAY);
  check('Retry-After 45s spreads over 45s', T.fallbackDelay({ kind: 'unavailable', retryAfterMs: 45e3 }, false, () => 1) === 45e3);
  check('Retry-After capped at 60s', T.fallbackDelay({ kind: 'unavailable', retryAfterMs: 600e3 }, false, () => 1) === 60e3);
  check('Retry-After seconds', T.parseRetryAfter('30') === 30e3);
  check('Retry-After date', T.parseRetryAfter(new Date(clock + 20e3).toUTCString(), clock) === 20e3);
  check('Retry-After junk', T.parseRetryAfter('soon') === 0);

  // ── getFeed end to end ────────────────────────────────────────
  const nwsAlerts = { json: { updated: iso(clock), features: [alert('direct', 'Wind Advisory', clock + 3600e3)] } };

  calls.length = 0; routes = { '/api/alerts': snap('alerts', 'ok', 12, { features: [] }), 'api.weather.gov': nwsAlerts };
  let r = await T.getFeed(fa, false, opts);
  check('snapshot ok: one request, ours', calls.length === 1 && calls[0] === '/api/alerts', calls);
  check('snapshot ok: fetchedAt from ageSeconds', r.fetchedAt === clock - 12e3 && r.source === 'snapshot');

  sleeps.length = 0; calls.length = 0; resetFeed(fa);
  routes = { 'api.weather.gov': nwsAlerts };   // /api/alerts -> 404 HTML
  r = await T.getFeed(fa, false, opts);
  check('404 + nothing on screen: NWS directly', calls.length === 2 && r.source === 'nws', calls);
  check('...after a jittered wait (≤10s)', sleeps.length === 1 && sleeps[0] === 5000, sleeps);

  let threw;
  sleeps.length = 0; calls.length = 0; resetFeed(fa);
  routes = { '/api/alerts': { status: 503, headers: { 'Retry-After': '30' }, json: { schema: 1, dataset: 'alerts', status: 'error', failingForSeconds: 40, data: null } }, 'api.weather.gov': nwsAlerts };
  threw = false;
  try { await T.getFeed(fa, false, opts); } catch (e) { threw = true; }
  check('cold 503 from us (NWS failing 40s): no NWS request', threw && calls.length === 1, calls);
  check('cold 503: Retry-After remembered', fa.retryAfterUntil === clock + 30e3, fa.retryAfterUntil - clock);

  sleeps.length = 0; calls.length = 0; resetFeed(fa);
  routes = { '/api/alerts': { status: 503, headers: { 'Retry-After': '120' }, text: '<html>Error 1027: daily request limit</html>' }, 'api.weather.gov': nwsAlerts };
  r = await T.getFeed(fa, false, opts);
  check('quota page, cold: NWS directly', r.source === 'nws' && calls.length === 2, calls);
  check('quota page: direct request spread over Retry-After (capped 60s)', sleeps[0] === 30e3, sleeps);
  check('quota page: snapshot not asked again before Retry-After', fa.retryAfterUntil === clock + 120e3);

  calls.length = 0; resetFeed(fa);
  routes = { '/api/alerts': { json: { schema: 1, dataset: 'alerts', status: 'ok', ageSeconds: 1, data: { features: 'nope' } } }, 'api.weather.gov': { json: { features: [null] } } };
  threw = false;
  try { await T.getFeed(fa, false, opts); } catch (e) { threw = String(e.message); }
  check('malformed snapshot and malformed NWS: refused', threw === 'NWS alerts reply was malformed', threw);
  calls.length = 0; resetFeed(fa);
  routes = { '/api/alerts': snap('hwo', 'ok', 1, { productText: 'x' }), 'api.weather.gov': { throws: true } };
  threw = false;
  try { await T.getFeed(fa, true, opts); } catch (e) { threw = true; }
  check('snapshot for the wrong dataset counts as a miss', threw && fa.snapshotMisses === 1);

  calls.length = 0; resetFeed(fa);
  routes = { '/api/alerts': snap('alerts', 'stale', 240, { features: [alert('kept', 'Tornado Warning', clock + 3600e3)] }, 11 * 60), 'api.weather.gov': { status: 503, json: {} } };
  r = await T.getFeed(fa, true, opts);
  check('NWS failing 11 min + NWS failing for us too: keep the snapshot', calls.length === 2 && r.source === 'snapshot', calls);
  calls.length = 0;
  r = await T.getFeed(fa, true, opts);
  check('failed direct request backs off', calls.length === 1 && fa.nextDirectAt - clock >= 1.5 * MIN, calls);
  resetFeed(fa);

  // a fault in our function (500, even with our schema) is "unavailable",
  // so the normal gated fallback still applies
  routes = { '/api/alerts': { status: 500, json: { schema: 1, dataset: 'alerts', status: 'fault', data: null } } };
  const fault = await T.fetchSnapshot(fa);
  check('function fault (500): unavailable, not "NWS failing"', fault.kind === 'unavailable', fault);

  // a body that stalls after the headers still times out
  routes = { '/api/alerts': { stallBody: true } };
  const before = new Set(timers.keys());
  const pending = T.fetchSnapshot(fa);
  await new Promise(res => setImmediate(res));
  const abortTimer = [...timers.keys()].find(id => !before.has(id) && timers.get(id).delay === CFG.SNAPSHOT_TIMEOUT);
  check('timeout still armed while the body downloads', !!abortTimer);
  if (abortTimer) fire(abortTimer);
  const stalled = await pending;
  check('stalled body: counts as unavailable (timed out)', stalled.kind === 'unavailable' && /timed out/.test(stalled.error), stalled);

  // oversized reply
  routes = { '/api/alerts': { text: '{"x":"' + 'a'.repeat(CFG.MAX_BYTES) + '"}' } };
  const big = await T.fetchSnapshot(fa);
  check('oversized reply refused', big.kind === 'unavailable' && /too large/.test(big.error), big.error);

  // ── never move to older data ──────────────────────────────────
  const cur = { data: { features: [] }, fetchedAt: clock - 10e3 };
  check('older snapshot vs newer direct: older', T.isOlderResult('alerts', { data: {}, fetchedAt: clock - 40e3 }, cur));
  check('newer snapshot: taken', !T.isOlderResult('alerts', { data: {}, fetchedAt: clock - 5e3 }, cur));
  const hwoCur = { data: { issuanceTime: '2026-12-09T12:00:00Z' }, fetchedAt: clock - 60e3 };
  check('HWO: an older outlook fetched later is still older', T.isOlderResult('hwo', { data: { issuanceTime: '2026-12-09T06:00:00Z' }, fetchedAt: clock }, hwoCur));
  check('HWO: a newer outlook wins', !T.isOlderResult('hwo', { data: { issuanceTime: '2026-12-09T13:00:00Z' }, fetchedAt: clock - 120e3 }, hwoCur));

  // ── drawing: fresh, stale, unavailable; never green unless fresh ──
  const C = els['alerts-container'], live = els['weather-data-status'];
  check('accept first result', T.acceptResult('alerts', { data: { features: [] }, fetchedAt: clock, status: 'ok', clockOffset: 0 }));
  T.drawAlerts();
  check('fresh + none: "No active alerts", green', /No active alerts/.test(C.innerHTML) && alertHeader.classList.contains('card-header--green'));
  check('older result is not taken', !T.acceptResult('alerts', { data: { features: [alert('old', 'Tornado Warning', clock + 3600e3)] }, fetchedAt: clock - 30e3, status: 'ok' }));
  T.drawAlerts();
  check('...and the screen keeps the newer data', !/HEAD-old/.test(C.innerHTML));
  const st = T.state();
  const staleTimer = timers.get(st.alertRedrawTimer);
  check('redraw timer set for when the data turns stale', staleTimer && staleTimer.delay > 3 * MIN && staleTimer.delay < 3 * MIN + 2000, staleTimer && staleTimer.delay);

  clock += 3 * MIN + 30e3;
  fire(T.state().alertRedrawTimer);
  check('stale + none: no "No active alerts"', !/No active alerts/.test(C.innerHTML) && /out of date/.test(C.innerHTML), C.innerHTML.slice(0, 200));
  check('stale + none: header not green', !/card-header--/.test(alertHeader.className), alertHeader.className);
  check('stale: links to NWS', /weather\.gov\/ffc/.test(C.innerHTML) && /alerts\.weather\.gov/.test(C.innerHTML));
  check('stale: live region says so', /out of date/.test(live.textContent), live.textContent);
  check('stale: status line flagged', els['alert-last-update'].classList.contains('is-stale'));

  clock += 2 * MIN;
  T.drawAlerts();
  check('past 5 min: unavailable', /unavailable/.test(C.innerHTML) && !/No active alerts/.test(C.innerHTML));
  check('unavailable: live region', /unavailable/.test(live.textContent));

  // fresh again, with an alert that expires in 40s
  T.acceptResult('alerts', { data: { features: [alert('w1', 'Tornado Warning', clock + 40e3), alert('a1', 'Wind Advisory', clock + 3600e3)] }, fetchedAt: clock, status: 'ok', clockOffset: 0 });
  T.drawAlerts();
  check('fresh again: live region says so', /up to date again/.test(live.textContent), live.textContent);
  check('fresh with a warning: red, both shown', alertHeader.classList.contains('card-header--red') && /HEAD-w1/.test(C.innerHTML) && /HEAD-a1/.test(C.innerHTML));
  const expTimer = timers.get(T.state().alertRedrawTimer);
  check('redraw timer set for the expiry', expTimer && expTimer.delay >= 40e3 && expTimer.delay < 41e3, expTimer && expTimer.delay);

  // the modal is open on the warning when it expires
  T.openAlertModal(alert('w1', 'Tornado Warning', clock + 40e3));
  els.alertModal.classList.add('active');
  clock += 41e3;
  fire(T.state().alertRedrawTimer);
  check('expired alert gone from the list', !/HEAD-w1/.test(C.innerHTML) && /HEAD-a1/.test(C.innerHTML));
  check('its open modal closed', !els.alertModal.classList.contains('active') && T.state().openAlertId === null);
  check('and the live region says why', /expired or was removed/.test(live.textContent), live.textContent);

  // stale with alerts: notice above, alerts kept, header by severity
  clock += 3 * MIN;
  T.drawAlerts();
  check('stale with alerts: notice and the alert', /out of date/.test(C.innerHTML) && /HEAD-a1/.test(C.innerHTML) && alertHeader.classList.contains('card-header--blue'));

  // hidden tab: timers throttled; shown again -> immediate redraw
  T.acceptResult('alerts', { data: { features: [alert('w2', 'Tornado Warning', clock + 30e3)] }, fetchedAt: clock, status: 'ok', clockOffset: 0 });
  T.drawAlerts();
  document.hidden = true;
  clock += 60e3;           // the expiry timer didn't fire (throttled)
  check('while hidden the expired alert is still drawn', /HEAD-w2/.test(C.innerHTML));
  document.hidden = false;
  T.refreshIfDue();
  check('shown again: redrawn at once, expired alert gone', !/HEAD-w2/.test(C.innerHTML) && /No active alerts/.test(C.innerHTML), C.innerHTML.slice(0, 120));

  // ── HWO card ──────────────────────────────────────────────────
  const H = els['activation-container'], HH = els['activation-header'];
  const greenText = '.SPOTTER INFORMATION STATEMENT...\nSpotter activation is not expected.\n$$';
  T.acceptResult('hwo', { data: { id: 'h1', issuanceTime: iso(clock - 3600e3), productText: greenText }, fetchedAt: clock, status: 'ok' });
  T.drawHwo();
  check('HWO fresh green', HH.classList.contains('card-header--green') && /No Spotter Activation/.test(H.innerHTML));
  clock += 7 * MIN;
  T.drawHwo();
  check('HWO stale: notice, header not green', /out of date/.test(H.innerHTML) && !/card-header--/.test(HH.className), HH.className);
  check('HWO stale: no "No Spotter Activation", a neutral item instead', !/No Spotter Activation/.test(H.innerHTML) && /not confirmed/.test(H.innerHTML) && /not expected/.test(H.innerHTML));
  clock += 60 * MIN;
  T.drawHwo();
  check('HWO past 60 min: unavailable, link to the NWS outlook', /unavailable/.test(H.innerHTML) && /product=HWO/.test(H.innerHTML) && !/No Spotter Activation/.test(H.innerHTML));

  console.log(failed ? `${failed} FAILED, ${passed} passed` : `ALL ${passed} PASSED`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
