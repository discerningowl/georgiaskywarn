#!/usr/bin/env node
// Home page snapshot client check (2026-12-09).
//
// Runs js/core.js and js/nws-api.js in a stub page with a fake fetch and
// checks how the page reads /api/alerts and /api/hwo: when it falls back to
// NWS directly, its back-off and jitter, and that expired alerts never draw.
// Never contacts NWS. Run after any change to the refresh code:
//
//   node scripts/test_snapshot_client.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const calls = [];
let routes = {};
async function fakeFetch(url) {
  calls.push(url);
  const route = Object.keys(routes).find(k => url.includes(k));
  const r = route ? routes[route] : { status: 404, text: '<html>not found</html>' };
  if (r.throws) throw new Error('network down');
  return new Response(r.text !== undefined ? r.text : JSON.stringify(r.json), { status: r.status || 200 });
}
const store = new Map();
const window = {};
const sandbox = {
  window, fetch: fakeFetch, Response, AbortController, Date, Math, JSON, Number, Promise,
  console: { log() {}, warn() {}, error() {} },
  localStorage: {
    getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k), key: i => [...store.keys()][i], get length() { return store.size; }
  },
  document: {
    readyState: 'complete', getElementById: () => null, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
    // just enough for UTILS.sanitizeHTML
    createElement: () => ({ set textContent(v) { this.innerHTML = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); } })
  },
  setTimeout, clearTimeout, setInterval, clearInterval
};
sandbox.window.localStorage = sandbox.localStorage;
sandbox.window.document = sandbox.document;
vm.createContext(sandbox);
for (const f of ['js/core.js', 'js/nws-api.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), sandbox, { filename: f });
}
const T = sandbox.window.NWSAPI._test;
const CFG = sandbox.window.CONFIG.NWS_API;

let failed = 0, passed = 0;
function check(name, cond, detail) {
  if (cond) passed++; else { failed++; console.error(`FAIL ${name}${detail !== undefined ? ': ' + JSON.stringify(detail) : ''}`); }
}
const iso = ms => new Date(ms).toISOString();
const snap = (status, ageSeconds, data) => ({ json: { schema: 1, status, ageSeconds, servedAt: iso(Date.now()), fetchedAt: iso(Date.now() - ageSeconds * 1000), data } });

(async () => {
  // ── back-off and jitter ───────────────────────────────────────
  const MIN = 60e3;
  check('jitter low end', T.jittered(MIN, () => 0) === Math.round(MIN * (1 - CFG.JITTER)));
  check('jitter high end', T.jittered(MIN, () => 1) === Math.round(MIN * (1 + CFG.JITTER)));
  check('no failures: the interval', T.nextDelay(MIN, 0, 4 * MIN, () => 0.5) === MIN);
  check('1 failure: the interval', T.nextDelay(MIN, 1, 4 * MIN, () => 0.5) === MIN);
  check('2 failures: double', T.nextDelay(MIN, 2, 4 * MIN, () => 0.5) === 2 * MIN);
  check('3 failures: 4x', T.nextDelay(MIN, 3, 4 * MIN, () => 0.5) === 4 * MIN);
  check('capped', T.nextDelay(MIN, 9, 4 * MIN, () => 0.5) === 4 * MIN);
  const spread = new Set(Array.from({ length: 50 }, () => T.nextDelay(MIN, 0, 4 * MIN)));
  check('real jitter spreads pages out', spread.size > 40, spread.size);

  // ── expiry ────────────────────────────────────────────────────
  const now = Date.now();
  check('expired', T.isAlertExpired({ properties: { expires: iso(now - 1) } }, now));
  check('not expired', !T.isAlertExpired({ properties: { expires: iso(now + 60e3) } }, now));
  check('no expires: kept', !T.isAlertExpired({ properties: {} }, now));
  const html = T.renderAllAlerts({ features: [
    { id: 'live', properties: { senderName: 'NWS Peachtree City GA', event: 'Tornado Warning', headline: 'LIVE-ONE', areaDesc: 'Fayette', expires: iso(now + 600e3) } },
    { id: 'gone', properties: { senderName: 'NWS Peachtree City GA', event: 'Tornado Warning', headline: 'GONE-ONE', areaDesc: 'Fayette', expires: iso(now - 1000) } }
  ] });
  check('render skips an expired alert', html.html.includes('LIVE-ONE') && !html.html.includes('GONE-ONE') && html.counts.total === 1, html.counts);

  // ── when to fall back to NWS ──────────────────────────────────
  const ok = { kind: 'snapshot', body: { status: 'ok' }, ageMs: 0 };
  const staleYoung = { kind: 'snapshot', body: { status: 'stale' }, ageMs: 5 * MIN };
  const staleOld = { kind: 'snapshot', body: { status: 'stale' }, ageMs: 11 * MIN };
  const down = { kind: 'unavailable' };
  check('snapshot ok: never', !T.shouldFallBack(ok, false, 0));
  check('stale under 10 min: never, even with nothing on screen', !T.shouldFallBack(staleYoung, false, 0));
  check('stale over 10 min: yes', T.shouldFallBack(staleOld, true, 0));
  check('unavailable, nothing on screen: yes at once', T.shouldFallBack(down, false, 1));
  check('unavailable, data on screen, first miss: no', !T.shouldFallBack(down, true, 1));
  check('unavailable, data on screen, second miss: yes', T.shouldFallBack(down, true, 2));

  // ── getFeed end to end with a fake fetch ──────────────────────
  const feed = T.feeds.alerts;
  const nwsAlerts = { json: { features: [{ id: 'direct' }] } };
  const reset = () => { calls.length = 0; feed.snapshotMisses = 0; feed.directFailures = 0; feed.nextDirectAt = 0; };

  reset(); routes = { '/api/alerts': snap('ok', 12, { features: [] }), 'api.weather.gov': nwsAlerts };
  let r = await T.getFeed(feed, false);
  check('snapshot ok: one request, ours', calls.length === 1 && calls[0] === '/api/alerts', calls);
  check('snapshot ok: fetchedAt from ageSeconds', Math.abs(Date.now() - 12e3 - r.fetchedAt) < 1000, r.fetchedAt);
  check('snapshot ok: source', r.source === 'snapshot' && r.status === 'ok');

  reset(); routes = { '/api/alerts': snap('stale', 300, { features: [] }), 'api.weather.gov': nwsAlerts };
  r = await T.getFeed(feed, true);
  check('stale 5 min: no NWS request', calls.length === 1 && r.status === 'stale', calls);

  reset(); routes = { 'api.weather.gov': nwsAlerts };   // /api/alerts -> 404 HTML (not deployed, or Functions limit)
  r = await T.getFeed(feed, false);
  check('404 + nothing on screen: NWS directly', calls.length === 2 && calls[1].startsWith('https://api.weather.gov/alerts/active') && r.source === 'nws', calls);

  reset(); routes = { '/api/alerts': { status: 503, json: { schema: 1, status: 'error', data: null } }, 'api.weather.gov': nwsAlerts };
  let threw = false;
  try { await T.getFeed(feed, true, { noFallbackDelay: true }); } catch (e) { threw = true; }
  check('503 + data on screen, first miss: no NWS request, error', threw && calls.length === 1, calls);
  r = await T.getFeed(feed, true, { noFallbackDelay: true });
  check('second miss in a row: NWS directly', calls.length === 3 && r.source === 'nws', calls);

  reset(); routes = { '/api/alerts': snap('stale', 700, { features: [{ id: 'kept' }] }), 'api.weather.gov': { status: 503, json: {} } };
  r = await T.getFeed(feed, true, { noFallbackDelay: true });
  check('stale 11 min + NWS also failing: keep the snapshot', calls.length === 2 && r.source === 'snapshot' && r.data.features[0].id === 'kept', { calls, r });

  // that failed direct request backs off: the next stale answer doesn't retry NWS
  calls.length = 0;
  r = await T.getFeed(feed, true, { noFallbackDelay: true });
  check('direct failure backs off: snapshot only', calls.length === 1 && r.source === 'snapshot', calls);
  check('direct back-off at least 2 intervals', feed.nextDirectAt - Date.now() > 1.5 * 60e3, feed.nextDirectAt - Date.now());
  feed.nextDirectAt = 0;   // back-off over
  routes['api.weather.gov'] = nwsAlerts;
  calls.length = 0;
  r = await T.getFeed(feed, true, { noFallbackDelay: true });
  check('after the back-off: NWS again, and success resets it', calls.length === 2 && r.source === 'nws' && feed.directFailures === 0, { calls, d: feed.directFailures });

  // expiry redraw timer
  check('next expiry: soonest future one', T.nextExpiryDelay([
    { properties: { expires: iso(now + 90e3) } }, { properties: { expires: iso(now + 30e3) } },
    { properties: { expires: iso(now - 5e3) } }, { properties: {} }
  ], now) === 30e3);
  check('next expiry: none', T.nextExpiryDelay([{ properties: {} }], now) === null);

  feed.directFailures = 0; feed.nextDirectAt = 0;
  reset(); routes = { '/api/alerts': { throws: true }, 'api.weather.gov': { throws: true } };
  threw = false;
  try { await T.getFeed(feed, false); } catch (e) { threw = true; }
  check('both down: error', threw && calls.length === 2, calls);

  console.log(failed ? `${failed} FAILED, ${passed} passed` : `ALL ${passed} PASSED`);
  process.exit(failed ? 1 : 0);
})();
