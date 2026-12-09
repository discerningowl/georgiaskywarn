/**
 * ──────────────────────────────────────────────────────────────
 * File:   nws-api.js
 * Author: Georgia SKYWARN Development Team
 * Purpose: Shared NWS API utilities for Georgia SKYWARN website
 *          - Fetch functions with timeout and retry logic
 *          - Cache management
 *          - Common constants and configuration
 * Version: 20261209a
 * Change-log:
 *   • 2026-12-09a – Review fixes for the snapshots (Codex review of 3fe2ec8)
 *                  - Never "No active alerts" / a green header on data that
 *                    isn't fresh: stale (3+ refreshes) and unavailable (past
 *                    MAX_AGE: alerts 5 min, HWO 60 min) show a notice with
 *                    the last update time and NWS links instead.
 *                  - A refresh never replaces newer data with an older copy
 *                    (isOlderResult).
 *                  - Fallback: 503 from our endpoint (NWS failing for us) no
 *                    longer sends cold pages to NWS until it has failed 10
 *                    min; direct requests wait a random 0-10s (cold) / 0-30s,
 *                    spread over Retry-After; the snapshot honours it too.
 *                  - Replies are shape- and size-checked; timeouts cover
 *                    the body.
 *                  - Redraw timers at the next expiry or staleness change;
 *                    a shown tab redraws at once; an open alert modal closes
 *                    when its alert expires or is dropped; polite live
 *                    region (#weather-data-status) for state changes.
 *   • 2026-12-09 – SCALING: read shared snapshots instead of calling NWS
 *                  - Alerts and the HWO now come from /api/alerts and /api/hwo
 *                    (Cloudflare Pages Functions, functions/api/), which ask
 *                    NWS once per refresh window for every visitor.
 *                  - Refreshes run on setTimeout chains with ±15% jitter and
 *                    exponential back-off (alerts up to 4 min, HWO up to 8);
 *                    focus/online/visibility go through the same schedule.
 *                  - Direct NWS requests are a gated fallback only (see
 *                    "SNAPSHOTS" below); no more 2/4/8s in-call retries.
 *                  - Expired alerts are dropped on every draw, including the
 *                    redraw after a failed refresh.
 *                  - "NWS not responding. Last update: ..." when the snapshot
 *                    says NWS is failing and the data is 3+ refreshes old.
 *   • 2026-10-12a – FEATURE: Alert type filter on Active Area Alerts
 *                  - The "Warnings | Watches | Alerts" count row in the status
 *                    bar is now three toggle buttons (aria-pressed), all on by
 *                    default. The blue bucket is relabeled "Advisories".
 *                  - renderAllAlerts() filters in two stages: county, then type.
 *                    Counts and header severity are computed from the
 *                    county-filtered set BEFORE the type filter, so hiding a
 *                    type never zeroes its own count and never makes the card
 *                    header look calmer than the real situation.
 *                  - Deliberately NOT persisted to localStorage (unlike the
 *                    county filter): a spotter who hides Warnings and forgets
 *                    must not return mid-event to a page that silently omits
 *                    them. A "Hiding ... showing X of Y" note
 *                    (#alert-filter-note) appears whenever any type is off.
 *                  - Toggle buttons are built once and updated in place, so
 *                    keyboard focus survives the re-render each toggle causes.
 *   • 2026-07-01a – DATA INTEGRITY FIX: data/*-counties.json restructured
 *                  - Root cause of a real false-match bug: ffc-counties.json's
 *                    GAC codes were systematically wrong (off by -2 or -4 FIPS)
 *                    for ~68 of 96 counties. Filtering by "Floyd" resolved to
 *                    GAC113, which is really Fayette's code, so any Fayette
 *                    alert incorrectly matched a Floyd filter.
 *                  - All 6 data/*-counties.json files rebuilt keyed by county
 *                    name (not GAC code), each storing every NWS code that
 *                    might reference that county: gac, same, and gaz (array,
 *                    since a few counties split into 2 forecast zones).
 *                  - loadFFCCounties() and renderAllAlerts()'s county filter
 *                    updated for the new schema; gacToSameCode() removed now
 *                    that real same/gaz codes are on file instead of derived.
 *                  - Filter now matches on GAC OR GAZ OR SAME OR areaDesc —
 *                    GAZ is a new, authoritative fourth layer (previously
 *                    zone-based products relied on SAME + areaDesc only).
 *   • 2026-06-30c – ROBUSTNESS FIX: County filter now also matches areaDesc
 *                  - geocode.SAME (added in 20260630a) is meant to always be
 *                    county-level, but in practice NWS only reliably
 *                    populates it for EAS-significant warning products.
 *                    Advisory-level products (Heat Advisory, etc.) aren't
 *                    EAS-required, so their SAME arrays can be sparse/empty
 *                    even though the county is plainly named in the alert
 *                  - Added a third match layer: parse properties.areaDesc
 *                    (the "Areas:" county list, always fully populated by
 *                    NWS regardless of product/geocode type) and match
 *                    county names directly as a final, most-reliable check
 *                  - Filter now matches on UGC OR SAME OR areaDesc
 *   • 2026-06-30b – BUG FIX: County filter silently cleared on partial input
 *                  - validateAndFilter() overwrote activeCountyFilter with an
 *                    empty Set whenever the in-progress token was an
 *                    unresolved-but-valid prefix (e.g. typing "Fayet" before
 *                    finishing "Fayette" or picking it from autocomplete)
 *                  - No error was shown (a partial match exists, so
 *                    hasError stayed false), so the alert list silently fell
 *                    back to showing ALL statewide alerts mid-keystroke, with
 *                    no indication the filter wasn't actually applied
 *                  - Fix: when every token is still an unresolved prefix
 *                    (newFilter empty, no error, input non-empty), keep
 *                    whatever activeCountyFilter was already set instead of
 *                    clearing it — display only changes once a token resolves
 *   • 2026-06-30 – BUG FIX: County filter missed zone-based alert products
 *                  - renderAllAlerts() only checked geocode.UGC against GAC
 *                    (county) codes. Warnings (Tornado, Flash Flood, etc.) are
 *                    county-geocoded so this worked for them, but advisory/
 *                    watch products (Heat Advisory, Wind Advisory, etc.) are
 *                    geocoded by forecast ZONE (GAZxxx) — the county filter
 *                    silently matched nothing for those, even when the county
 *                    was clearly listed in areaDesc (reported by Jack: Heat
 *                    Advisory listing "Fayette" didn't show when filtering by
 *                    Fayette county)
 *                  - Added gacToSameCode() + a geocode.SAME check, since SAME
 *                    (EAS FIPS codes) are always county-level regardless of
 *                    product type. Filter now matches on UGC OR SAME.
 *   • 2026-01-10b – ENHANCEMENT: Dynamic alert card header color based on severity
 *                  - Header now changes color: red (warnings), yellow (watches), blue (other), green (none)
 *                  - Matches spotter activation card behavior
 *                  - Updates on both initial load and auto-refresh
 *   • 2026-01-10 – CRITICAL FIX: Changed alert query from zone-based to area-based
 *                  - Now queries ?area=GA instead of ?zone=GAZ001,...
 *                  - Flash flood warnings use COUNTY codes (GAC###), not zone codes
 *                  - Previous zone query missed county-based warnings
 *                  - Now retrieves ALL GA alerts, filters to FFC on client side
 *   • 2026-01-09g – CRITICAL FIX: Added color detection to openAlertModal()
 *                  - Was missing from nws-api.js causing watches to show red
 *                  - Now properly applies --red, --yellow, --blue classes
 *                  - Dashboard alerts now show correct modal colors
 *   • 2026-01-06c – UX: Improved alert formatting - "Expires" now on separate line
 *   • 2026-01-06b – CORS FIX: Removed custom headers that trigger CORS preflight
 *                  - Custom Cache-Control/Pragma headers cause CORS preflight (OPTIONS request)
 *                  - NWS API doesn't support CORS preflight requests, blocks all requests
 *                  - Changed to cache: 'reload' (simple request, no CORS preflight)
 *                  - Only User-Agent header remains (required by NWS, doesn't trigger CORS)
 *   • 2026-01-06a – CRITICAL FIX: Changed cache-busting strategy from URL params to HTTP headers
 *                  - NWS API rejects unknown query parameters with HTTP 400 errors
 *                  - Removed getCacheBustingParam() function (no longer needed)
 *   • 2026-01-06 – MAJOR UPDATE: Dynamic cache-busting and separate refresh timers
 *                  - Changed HWO cache TTL from 4 hours to 15 minutes (in config.js)
 *                  - Split auto-refresh into separate timers: Alerts=5min, HWO=15min
 *                  - Guarantees fresh data while respecting NWS rate limits
 *   • 2026-01-03f – CLEANUP: Remove $$ end-of-message marker from spotter statement display
 *   • 2026-01-03e – UX ENHANCEMENT: Display full SPOTTER INFORMATION STATEMENT
 *                  - Now shows entire spotter statement section instead of just matched phrase
 *                  - Changed label from "Matched Text" to "Spotter Information Statement"
 *                  - Keeps matchedText for pattern detection, displays fullText to users
 *                  - Provides complete context for spotters to understand activation status
 *   • 2026-01-03c – UX IMPROVEMENT: Reformatted activation status display
 *                  - Moved "Matched Text" to bottom of description (was at top)
 *                  - Removed bold formatting from matched text for consistency
 *                  - Changed "Outlook Issued" from <small> to <p> for readability
 *                  - Applied changes to all three levels (RED/YELLOW/GREEN)
 *   • 2026-01-03b – CRITICAL FIX: Improved parseSpotterActivation() accuracy
 *                  - Now extracts and focuses on .SPOTTER INFORMATION STATEMENT. section
 *                  - Added debug logging for pattern matches
 *                  - Changed to use textToSearch instead of full productText
 *   • 2026-01-03 – CRITICAL FIX: Fixed displayActivationStatus() function
 *                  - Replaced non-existent .activated and .confidence properties
 *                  - Now correctly checks activationInfo.level (red/yellow/green)
 *                  - Added proper header color changes for each level
 *   • 2026-01-02j – Added defensive error checking for browser cache issues
 *   • 2026-01-02h – Updated spotter activation to three-level system (RED/YELLOW/GREEN)
 *                   parseSpotterActivation() now returns {level, matchedText}
 *                   displayActivationStatus() handles all three urgency levels
 *   • 2026-01-02 – Initial creation, consolidating NWS API logic
 *                  from scripts.js and dashboard-scripts.js
 * ──────────────────────────────────────────────────────────────
 */

// Export as IIFE to avoid polluting global scope
// Exposes single global: window.NWSAPI
(function () {
  'use strict';

  // ========================================================================
  // CONFIGURATION (using centralized CONFIG module)
  // ========================================================================

  // Import constants from CONFIG module
  const { NWS_API, CACHE_TTL, CACHE_KEYS } = window.CONFIG;

  // ========================================================================
  // COUNTY FILTER STATE
  // ========================================================================
  let ffcCounties = {};        // { "GAC111": "Fayette", ... } (derived from ffcCountyData)
  let ffcCountiesReverse = {}; // { "fayette": "GAC111", ... }
  let ffcCountyData = {};      // { "GAC111": { same: "013111", gaz: ["GAZ054"] }, ... }
  let activeCountyFilter = new Set(); // GAC codes currently filtering alerts

  // ========================================================================
  // ALERT TYPE FILTER STATE
  // ========================================================================
  // The three alert buckets shown in the status bar. `countKey` is the matching
  // field on the counts object returned by renderAllAlerts().
  const ALERT_TYPES = [
    { key: 'warning',  countKey: 'warnings',   colorClass: 'legend-red',    singular: 'Warning',  plural: 'Warnings'   },
    { key: 'watch',    countKey: 'watches',    colorClass: 'legend-yellow', singular: 'Watch',    plural: 'Watches'    },
    { key: 'advisory', countKey: 'advisories', colorClass: 'legend-blue',   singular: 'Advisory', plural: 'Advisories' }
  ];
  // Types currently shown. All on by default. Intentionally NOT persisted to
  // localStorage (nor is the county filter, since 2026-11-06): it resets on
  // every page load so a forgotten filter can never hide a Warning from a
  // spotter mid-event.
  const activeTypeFilter = new Set(ALERT_TYPES.map(t => t.key));

  // NOTE: data/ffc-counties.json (and the other 5 CWA county files) are keyed
  // by county name and store every NWS code that might reference that county:
  //   gac  - county-based UGC code, used by warnings (Tornado, Flash Flood, etc.)
  //   same - 6-digit EAS/SAME FIPS code, always county-level regardless of
  //          product type (drives EAS broadcast triggering)
  //   gaz  - public forecast zone UGC code(s), used by advisory/watch-level
  //          products (Heat Advisory, Wind Advisory, etc.). NOT derivable from
  //          FIPS - independently assigned per NWS directive 10-507. A county
  //          can have more than one zone (e.g. Fulton splits into north/south).
  // Previously this file derived `same` via a FIPS-arithmetic formula
  // (gacToSameCode()) and had no way to match `gaz` at all, silently falling
  // back to the areaDesc text-match layer for every zone-based product. Both
  // gaps are closed now that the data files carry real, NWS-sourced codes.

  // ========================================================================
  // SNAPSHOTS (2026-12-09)
  // ========================================================================
  // The page reads our own shared copies of the NWS data, /api/alerts and
  // /api/hwo (functions/api/_snapshot.js), instead of calling api.weather.gov
  // from every browser. Cloudflare asks NWS about three times a minute per
  // data centre however many people have the page open.
  //
  // A snapshot answer carries:
  //   status        "ok"; "stale" when NWS is failing and this is the last
  //                 good copy; "error" (HTTP 503, no data) when there is no
  //                 copy young enough to serve
  //   fetchedAt     when Cloudflare last got a good answer from NWS
  //   sourceUpdated NWS's own time for that answer
  //   failingForSeconds  how long NWS has been failing for Cloudflare
  //   servedAt / ageSeconds, so a wrong clock here can't misjudge age
  //
  // WHAT IS SHOWN. Data is "fresh" up to 3 refresh intervals old, "stale"
  // up to MAX_AGE (alerts 5 min, HWO 60 min), then "unavailable". Only fresh
  // data may say "no active alerts" or "no spotter activation": anything
  // else shows a notice with the time of the last update and links to NWS,
  // and the card header goes navy, never green. Alerts we still have are
  // kept on screen under that notice (minus expired ones), since hiding a
  // real warning because our copy is old would be worse. A refresh never
  // replaces what is on screen with an older copy (isOlderResult).
  //
  // DIRECT NWS FALLBACK. The page asks api.weather.gov itself only when our
  // snapshot can't help:
  //   - our endpoint is unreachable (network error, 404, a Cloudflare error
  //     page or the daily Functions limit, a malformed body) and either
  //     nothing is on screen yet, or it has missed FALLBACK_AFTER_FAILURES
  //     times in a row; or
  //   - our endpoint works but says NWS has been failing for it for
  //     STALE_FALLBACK_AFTER (10 min). That covers NWS refusing Cloudflare
  //     while still answering browsers.
  // A shorter NWS failure never sends browsers to NWS: they would only add
  // load to a server that is already struggling.
  // Herd control: every direct request waits a random time first (up to 10s
  // with nothing on screen, 30s otherwise, or spread over the endpoint's
  // Retry-After when it sent one, capped at 60s); the snapshot itself is not
  // asked again before its Retry-After; one attempt per refresh (no quick
  // retries); failed direct requests back off on their own, doubling up to
  // the feed's cap, even while the snapshot keeps answering. Worst case is
  // the load the site always put on NWS, spread out, never more. The
  // snapshot is tried first every time, so the page moves back to it on its
  // own.

  /**
   * GET a JSON document with a timeout that covers the whole body, not just
   * the headers, and a size cap.
   * @returns {Promise<{status: number, json: any, retryAfterMs: number}>}
   *   json is null when the body isn't JSON
   * @throws on network failure, timeout or an oversized body
   */
  async function fetchJSONWithTimeout(url, options = {}, timeout = NWS_API.TIMEOUT) {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      const declared = Number(response.headers && response.headers.get && response.headers.get('Content-Length'));
      if (declared > NWS_API.MAX_BYTES) throw new Error('reply too large');
      const text = await response.text();   // still under the timeout
      if (text.length > NWS_API.MAX_BYTES) throw new Error('reply too large');
      let json = null;
      try { json = JSON.parse(text); } catch (e) { /* an HTML error page */ }
      const retryAfter = response.headers && response.headers.get && response.headers.get('Retry-After');
      return { status: response.status, json, retryAfterMs: parseRetryAfter(retryAfter) };
    } catch (err) {
      if (err && err.name === 'AbortError') throw new Error('timed out');
      throw err;
    } finally {
      clearTimeout(id);
    }
  }

  /** Retry-After (seconds, or an HTTP date) in ms; 0 if absent or unreadable. */
  function parseRetryAfter(value, nowMs = Date.now()) {
    if (!value) return 0;
    const secs = Number(value);
    if (Number.isFinite(secs)) return Math.max(0, Math.min(secs, 3600)) * 1000;
    const at = Date.parse(value);
    return Number.isFinite(at) ? Math.max(0, Math.min(at - nowMs, 3600e3)) : 0;
  }

  /** Direct NWS request: the required User-Agent, no browser cache. */
  function fetchNWS(url) {
    return fetchJSONWithTimeout(url, {
      cache: 'reload', // bypass the browser cache (no CORS preflight)
      headers: { 'User-Agent': NWS_API.USER_AGENT }
    });
  }

  /** The shapes the page can draw; anything else counts as no answer. */
  function validAlertsData(d) {
    return !!d && Array.isArray(d.features) &&
      d.features.every(f => f && typeof f === 'object' && f.properties && typeof f.properties === 'object');
  }
  function validHwoData(d) {
    return !!d && typeof d.productText === 'string' && d.productText.trim() !== '';
  }

  /** A delay within ±JITTER of `ms`, so open pages don't refresh in step. */
  function jittered(ms, rand = Math.random) {
    return Math.round(ms * (1 - NWS_API.JITTER + 2 * NWS_API.JITTER * rand()));
  }

  /**
   * Wait before the next refresh: the interval while things work, doubling
   * per failure in a row up to a cap, always jittered.
   */
  function nextDelay(interval, failures, maxBackoff, rand = Math.random) {
    const base = failures > 0 ? Math.min(interval * Math.pow(2, failures - 1), maxBackoff) : interval;
    return jittered(base, rand);
  }

  /**
   * Hide an alert once its `expires` time has passed (the same rule as
   * functions/api/_snapshot.js). `ends` is not used: NWS keeps the alert
   * active until the message expires or is updated, and so do we.
   */
  function isAlertExpired(feature, nowMs) {
    const t = Date.parse(feature && feature.properties && feature.properties.expires);
    return Number.isFinite(t) && t <= nowMs;
  }

  /**
   * Should this refresh ask NWS directly? See DIRECT NWS FALLBACK above.
   * @param {Object} outcome - from fetchSnapshot()
   * @param {boolean} hasData - something is already on screen
   * @param {number} missesInARow - unreachable-endpoint misses including this one
   */
  function shouldFallBack(outcome, hasData, missesInARow) {
    if (outcome.kind === 'snapshot') {
      return outcome.body.status === 'stale' && outcome.failingForMs >= NWS_API.STALE_FALLBACK_AFTER;
    }
    if (outcome.kind === 'upstream') {
      return outcome.failingForMs >= NWS_API.STALE_FALLBACK_AFTER;
    }
    return !hasData || missesInARow >= NWS_API.FALLBACK_AFTER_FAILURES;
  }

  /** Random wait before a direct NWS request (see "Herd control"). */
  function fallbackDelay(outcome, hasData, rand = Math.random) {
    let cap = hasData ? NWS_API.FALLBACK_MAX_DELAY : NWS_API.FALLBACK_COLD_MAX_DELAY;
    if (outcome.retryAfterMs) cap = Math.max(cap, Math.min(outcome.retryAfterMs, 60 * 1000));
    return Math.round(rand() * cap);
  }

  /**
   * Ask our snapshot endpoint once.
   * @returns {Promise<Object>} one of
   *   {kind:'snapshot', body, ageMs, fetchedAt, clockOffset, failingForMs}
   *   {kind:'upstream', failingForMs, lastGoodAt, retryAfterMs}  (503: NWS failing for us)
   *   {kind:'unavailable', error, retryAfterMs}                   (our endpoint is not working)
   */
  async function fetchSnapshot(feed) {
    let reply;
    try {
      reply = await fetchJSONWithTimeout(feed.url, { cache: 'no-store' }, NWS_API.SNAPSHOT_TIMEOUT);
    } catch (err) {
      return { kind: 'unavailable', error: `snapshot ${err.message || 'unreachable'}`, retryAfterMs: 0 };
    }
    const receivedAt = Date.now();
    const body = reply.json;
    const ours = body && body.schema === 1 && body.dataset === feed.name;
    if (ours && reply.status === 200 && (body.status === 'ok' || body.status === 'stale') && feed.valid(body.data)) {
      const ageMs = Math.max(0, (Number(body.ageSeconds) || 0) * 1000);
      const servedAt = Date.parse(body.servedAt);
      return {
        kind: 'snapshot',
        body,
        ageMs,
        fetchedAt: receivedAt - ageMs,   // on this device's clock
        clockOffset: Number.isFinite(servedAt) ? servedAt - receivedAt : 0,
        failingForMs: Math.max(0, (Number(body.failingForSeconds) || 0) * 1000)
      };
    }
    if (ours && reply.status === 503 && body.status === 'error') {
      return {
        kind: 'upstream',
        error: `snapshot unavailable: ${body.lastError || 'no data'}`,
        failingForMs: Math.max(0, (Number(body.failingForSeconds) || 0) * 1000),
        lastGoodAt: Date.parse(body.lastGoodAt) || 0,
        retryAfterMs: reply.retryAfterMs
      };
    }
    return { kind: 'unavailable', error: `snapshot HTTP ${reply.status}`, retryAfterMs: reply.retryAfterMs };
  }

  // ========================================================================
  // DIRECT NWS REQUESTS (fallback only)
  // ========================================================================

  /**
   * Fetch active Georgia alerts straight from NWS, once (no quick retries:
   * those bunched every open page together after an outage). The caller
   * keeps only NWS Peachtree City's alerts.
   * @returns {Promise<Object>} - Alert data from API
   */
  async function fetchAlerts() {
    // Query by area=GA to get BOTH zone-based AND county-based alerts
    // (Flash flood warnings use county codes, not zone codes)
    const reply = await fetchNWS(`${NWS_API.BASE_URL}/alerts/active?area=GA`);
    if (reply.status !== 200) throw new Error(`NWS API error: ${reply.status}`);
    if (!validAlertsData(reply.json)) throw new Error('NWS alerts reply was malformed');
    console.log(`[NWS API] Direct fetch: ${reply.json.features.length} alerts`);
    return reply.json;
  }

  /**
   * Fetch the latest Hazardous Weather Outlook straight from NWS, once.
   * @returns {Promise<Object>} - HWO product data {issuanceTime, productText, id}
   */
  async function fetchHazardousOutlook() {
    const list = await fetchNWS(`${NWS_API.BASE_URL}/products/types/HWO/locations/${NWS_API.OFFICE}`);
    if (list.status !== 200) throw new Error(`NWS API error: ${list.status}`);
    const latest = list.json && Array.isArray(list.json['@graph']) ? list.json['@graph'][0] : null;
    if (!latest || typeof latest['@id'] !== 'string' || !latest['@id'].startsWith(`${NWS_API.BASE_URL}/`)) {
      throw new Error('No HWO products found for FFC');
    }
    const product = await fetchNWS(latest['@id']);
    if (product.status !== 200) throw new Error(`Product fetch error: ${product.status}`);
    const data = {
      issuanceTime: product.json && product.json.issuanceTime,
      productText: product.json && product.json.productText,
      id: product.json && product.json.id
    };
    if (!validHwoData(data)) throw new Error('NWS HWO reply was malformed');
    return data;
  }

  // ========================================================================
  // DASHBOARD FUNCTIONS
  // ========================================================================

  // Saved copies in localStorage (same key names as before): they let a new
  // tab or a reload show data at once. Each holds a "result" (see getFeed).
  const dashboardCache = window.UTILS.createCache(CACHE_KEYS.HWO, CACHE_TTL.HWO);
  const alertsCache = window.UTILS.createCache(CACHE_KEYS.ALERTS, CACHE_TTL.ALERTS);
  let currentOutlookData = null;
  let currentActivationLevel = 'green'; // Track current activation level for modal colors
  let alertDataCache = [];
  let openAlertId = null;               // the alert shown in the details modal

  // Newest data that rendered, kept in memory so a failed refresh (or a filter
  // click after the 1-minute cache expired) never blanks alerts that were
  // already on screen. *FetchAt is when NWS last answered (on this device's
  // clock), not when we redrew.
  let lastAlertResult = null;
  let lastAlertData = null;
  let lastAlertFetchAt = 0;
  let lastAlertStatus = 'ok';
  let alertClockOffset = 0;   // server clock minus ours, for the expiry check
  let lastHwoResult = null;
  let lastHwoFetchAt = 0;
  let lastHwoStatus = 'ok';
  const STALE_AFTER_TICKS = 3; // data older than this many refresh intervals is no longer "fresh"
  const announced = { alerts: 'fresh', hwo: 'fresh' };   // last state read out by the live region

  // One entry per dataset: where to ask, how often, and refresh state.
  const feeds = {
    alerts: {
      name: 'alerts',
      url: NWS_API.SNAPSHOT_URLS.ALERTS,
      interval: CACHE_TTL.ALERTS,
      maxBackoff: NWS_API.BACKOFF_MAX.ALERTS,
      maxAge: NWS_API.MAX_AGE.ALERTS,
      valid: validAlertsData,
      direct: async () => fetchAlerts(),
      failures: 0, snapshotMisses: 0, inFlight: false, timer: null, nextDueAt: 0,
      directFailures: 0, nextDirectAt: 0, retryAfterUntil: 0
    },
    hwo: {
      name: 'hwo',
      url: NWS_API.SNAPSHOT_URLS.HWO,
      interval: CACHE_TTL.HWO,
      maxBackoff: NWS_API.BACKOFF_MAX.HWO,
      maxAge: NWS_API.MAX_AGE.HWO,
      valid: validHwoData,
      direct: async () => fetchHazardousOutlook(),
      failures: 0, snapshotMisses: 0, inFlight: false, timer: null, nextDueAt: 0,
      directFailures: 0, nextDirectAt: 0, retryAfterUntil: 0
    }
  };

  const realSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  /**
   * Get fresh data for a feed: our snapshot first, NWS directly only when
   * shouldFallBack() says so.
   * @param {Object} opts - {sleep, rand}, replaced in tests
   * @returns {Promise<Object>} result {data, fetchedAt, status, sourceUpdated, source, clockOffset}
   * @throws when neither answered
   */
  async function getFeed(feed, hasData, opts = {}) {
    const sleep = opts.sleep || realSleep;
    const rand = opts.rand || Math.random;
    const outcome = await fetchSnapshot(feed);
    feed.snapshotMisses = outcome.kind === 'unavailable' ? feed.snapshotMisses + 1 : 0;
    // Honour Retry-After: the scheduler won't ask the snapshot again before it.
    feed.retryAfterUntil = outcome.retryAfterMs ? Date.now() + outcome.retryAfterMs : 0;

    const snapResult = outcome.kind === 'snapshot' ? {
      data: outcome.body.data,
      fetchedAt: outcome.fetchedAt,
      status: outcome.body.status,
      sourceUpdated: outcome.body.sourceUpdated,
      source: 'snapshot',
      clockOffset: outcome.clockOffset
    } : null;

    // Not now: the rules say no, or the last direct request failed and its
    // back-off hasn't run out.
    if (!shouldFallBack(outcome, hasData, feed.snapshotMisses) || Date.now() < feed.nextDirectAt) {
      if (snapResult) return snapResult;
      throw new Error(outcome.error);
    }

    await sleep(fallbackDelay(outcome, hasData, rand));
    console.warn(`[NWS API] ${feed.name}: snapshot ${outcome.kind}, asking NWS directly`);
    try {
      const data = await feed.direct();
      feed.directFailures = 0;
      feed.nextDirectAt = 0;
      const sourceUpdated = feed.name === 'hwo' ? (data.issuanceTime || null) : (data.updated || null);
      return { data, fetchedAt: Date.now(), status: 'ok', sourceUpdated, source: 'nws', clockOffset: 0 };
    } catch (err) {
      feed.directFailures++;
      feed.nextDirectAt = Date.now() + nextDelay(feed.interval, feed.directFailures + 1, feed.maxBackoff, rand);
      if (snapResult) return snapResult;   // stale beats nothing
      throw err;
    }
  }

  /**
   * Is `next` older than what is on screen? Then it must not replace it
   * (a snapshot can lag a direct NWS answer, or a slow reply can land after
   * a newer one). Alerts are ranked by when NWS answered; the HWO by its
   * issuance time first, then by when NWS answered.
   */
  function isOlderResult(feedName, next, current) {
    if (!current || !current.data) return false;
    if (feedName === 'hwo') {
      const a = Date.parse(next.data && next.data.issuanceTime) || 0;
      const b = Date.parse(current.data && current.data.issuanceTime) || 0;
      if (a !== b) return a < b;
    }
    return (next.fetchedAt || 0) < (current.fetchedAt || 0);
  }

  /**
   * 'fresh' (up to 3 refreshes old), 'stale' (up to maxAge) or 'unavailable'.
   */
  function dataState(fetchedAt, interval, maxAge, nowMs = Date.now()) {
    if (!fetchedAt) return 'unavailable';
    const age = nowMs - fetchedAt;
    if (age <= STALE_AFTER_TICKS * interval) return 'fresh';
    if (age <= maxAge) return 'stale';
    return 'unavailable';
  }

  /** Read a state change out to screen-reader users (polite live region). */
  function announce(feedName, state, fetchedAt) {
    if (announced[feedName] === state) return;
    announced[feedName] = state;
    const el = document.getElementById('weather-data-status');
    if (!el) return;
    const what = feedName === 'alerts' ? 'Weather alert data' : 'Spotter activation status';
    const time = fetchedAt ? formatClock(fetchedAt) : 'unknown';
    el.textContent = state === 'fresh' ? `${what} is up to date again.`
      : state === 'stale' ? `${what} is out of date. Last update ${time}.`
      : `${what} is unavailable. Last update ${time}. Check weather.gov.`;
  }

  function formatClock(ms) {
    return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }

  /**
   * Sanitize HTML to prevent XSS
   * Uses UTILS.sanitizeHTML with newline conversion
   */
  function sanitizeHTML(str) {
    return window.UTILS.sanitizeHTML(str, true);
  }

  /**
   * Parse HWO text to determine spotter activation status
   * @param {string} productText - HWO product text
   * @returns {Object} - {level: 'red'|'yellow'|'green', matchedText: string, fullText: string}
   */
  function parseSpotterActivation(productText) {
    if (!productText) {
      return { level: 'green', matchedText: '', fullText: '' };
    }

    // Verify CONFIG is loaded correctly
    if (!window.CONFIG || !window.CONFIG.ACTIVATION_PATTERNS) {
      console.error('[NWS API] CONFIG not loaded! Browser may be using cached config.js');
      console.error('[NWS API] Please hard refresh: Ctrl+Shift+R (Windows) or Cmd+Shift+R (Mac)');
      return { level: 'green', matchedText: '', fullText: '' };
    }

    // Use activation patterns from CONFIG (three-level system)
    const { RED, YELLOW, GREEN } = window.CONFIG.ACTIVATION_PATTERNS;

    // Verify all pattern arrays exist
    if (!RED || !YELLOW || !GREEN) {
      console.error('[NWS API] ACTIVATION_PATTERNS incomplete! Loaded patterns:', Object.keys(window.CONFIG.ACTIVATION_PATTERNS));
      console.error('[NWS API] Expected: RED, YELLOW, GREEN');
      console.error('[NWS API] Browser is loading OLD cached config.js - please hard refresh!');
      return { level: 'green', matchedText: '', fullText: '' };
    }

    // Extract the SPOTTER INFORMATION STATEMENT section for more accurate parsing
    // This section contains the official spotter activation status
    const spotterSectionMatch = productText.match(/\.SPOTTER INFORMATION STATEMENT\.\.\.([\s\S]*?)(?=\n\.\w+|$)/i);
    const textToSearch = spotterSectionMatch ? spotterSectionMatch[1] : productText;
    const fullText = spotterSectionMatch ? spotterSectionMatch[1].trim().replace(/\$\$/g, '') : '';

    console.log('[NWS API] Parsing spotter activation from:', spotterSectionMatch ? 'SPOTTER INFORMATION STATEMENT section' : 'full HWO text');

    // Check RED patterns first (activation requested/likely)
    for (const pattern of RED) {
      const match = textToSearch.match(pattern);
      if (match) {
        console.log('[NWS API] RED activation detected:', match[0]);
        return { level: 'red', matchedText: match[0], fullText };
      }
    }

    // Check YELLOW patterns second (encouraged but not requested)
    // Must check before GREEN to catch "not requested but encouraged" phrasing
    for (const pattern of YELLOW) {
      const match = textToSearch.match(pattern);
      if (match) {
        console.log('[NWS API] YELLOW activation detected:', match[0]);
        return { level: 'yellow', matchedText: match[0], fullText };
      }
    }

    // Check GREEN patterns third (explicit stand down language)
    for (const pattern of GREEN) {
      const match = textToSearch.match(pattern);
      if (match) {
        console.log('[NWS API] GREEN (stand down) detected:', match[0]);
        return { level: 'green', matchedText: match[0], fullText };
      }
    }

    // Default to GREEN if no patterns match (no mention = no activation)
    return { level: 'green', matchedText: '', fullText };
  }

  /**
   * Display spotter activation status in the dashboard
   * @param {Object} activationInfo - Activation info from parseSpotterActivation
   * @param {string} issuanceTime - ISO timestamp
   */
  function displayActivationStatus(activationInfo, issuanceTime) {
    const container = document.getElementById('activation-container');
    const header = document.getElementById('activation-header');

    if (!container || !header) return;

    // Store current activation level for modal header color
    currentActivationLevel = activationInfo.level || 'green';

    let statusHTML = '';
    let headerClass = 'card-header--green';

    if (activationInfo.level === 'red') {
      // RED - Activation requested or likely needed
      headerClass = 'card-header--red';
      statusHTML = `
        <div class="alert-item alert-warning outlook-trigger"
             role="button"
             tabindex="0"
             aria-label="Click to view full hazardous weather outlook">
          <div class="alert-header">🚨 SPOTTER ACTIVATION REQUESTED</div>
          <div class="alert-description">
            <p><strong>Action Required:</strong> Monitor weather conditions and report severe weather to NWS Atlanta via the SKYWARN repeater network. Activation is requested or likely needed.</p>
            ${activationInfo.fullText ? `<p><strong>Spotter Information Statement:</strong><br>${sanitizeHTML(activationInfo.fullText)}</p>` : ''}
          </div>
          <div class="alert-meta">
            <p><strong>Outlook Issued:</strong> ${new Date(issuanceTime).toLocaleString()}</p>
          </div>
          <div class="alert-more">Click to view full outlook →</div>
        </div>
        <div style="margin-top: 1rem;">
          <a href="/spotters#submitcard" class="btn btn-red">How to Submit Reports →</a>
        </div>
      `;
    } else if (activationInfo.level === 'yellow') {
      // YELLOW - Monitor & report if seen (encouraged but not requested)
      headerClass = 'card-header--yellow';
      statusHTML = `
        <div class="alert-item alert-watch outlook-trigger"
             role="button"
             tabindex="0"
             aria-label="Click to view full hazardous weather outlook">
          <div class="alert-header">⚠️ SPOTTER REPORTS ENCOURAGED</div>
          <div class="alert-description">
            <p><strong>Action:</strong> While spotter activation is not formally requested, you are encouraged to monitor conditions and report any observed severe weather, damaging winds, hail, or heavy rain to NWS Atlanta.</p>
            ${activationInfo.fullText ? `<p><strong>Spotter Information Statement:</strong><br>${sanitizeHTML(activationInfo.fullText)}</p>` : ''}
          </div>
          <div class="alert-meta">
            <p><strong>Outlook Issued:</strong> ${new Date(issuanceTime).toLocaleString()}</p>
          </div>
          <div class="alert-more">Click to view full outlook →</div>
        </div>
        <div style="margin-top: 1rem;">
          <a href="/spotters#submitcard" class="btn btn-yellow">How to Submit Reports →</a>
        </div>
      `;
    } else {
      statusHTML = `
        <div class="alert-item outlook-trigger"
             role="button"
             tabindex="0"
             aria-label="Click to view full hazardous weather outlook"
             style="background: rgba(74, 211, 142, 0.15); border-left: 4px solid var(--accent-green);">
          <div class="alert-header">✓ No Spotter Activation Currently Required</div>
          <div class="alert-description">
            <p>The latest Hazardous Weather Outlook does not indicate spotter activation at this time. Continue to monitor conditions and always report any severe weather you observe.</p>
            ${activationInfo.fullText ? `<p><strong>Spotter Information Statement:</strong><br>${sanitizeHTML(activationInfo.fullText)}</p>` : ''}
          </div>
          <div class="alert-meta">
            <p><strong>Outlook Issued:</strong> ${new Date(issuanceTime).toLocaleString()}</p>
          </div>
          <div class="alert-more">Click to view full outlook →</div>
        </div>
      `;
    }

    header.className = `card-header ${headerClass}`;
    container.innerHTML = statusHTML;

    // Add event listener to the outlook trigger (CSP-compliant)
    const trigger = container.querySelector('.outlook-trigger');
    if (trigger) {
      trigger.addEventListener('click', openOutlookModal);
      trigger.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openOutlookModal();
        }
      });
    }
  }

  /**
   * Open the HWO modal
   */
  function openOutlookModal() {
    const modal = document.getElementById('outlookModal');
    const modalTitle = document.getElementById('outlookModalTitle');
    const modalBody = document.getElementById('outlookModalBody');
    const modalHeader = modal?.querySelector('.modal-header');

    if (!modal || !modalTitle || !modalBody || !modalHeader || !currentOutlookData) return;

    // Set modal header color based on current activation level
    modalHeader.classList.remove('modal-header--red', 'modal-header--yellow', 'modal-header--green');
    if (currentActivationLevel === 'red') {
      modalHeader.classList.add('modal-header--red');
    } else if (currentActivationLevel === 'yellow') {
      modalHeader.classList.add('modal-header--yellow');
    } else {
      modalHeader.classList.add('modal-header--green');
    }

    const formattedTime = new Date(currentOutlookData.issuanceTime).toLocaleString('en-US', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short'
    });

    const formattedText = currentOutlookData.productText
      .split('\n')
      .map(line => line.trim())
      .join('\n');

    // Sanitize API-sourced values before inserting into innerHTML
    const safeText = window.UTILS.sanitizeHTML(formattedText, true).replace(/<br>/g, '\n');
    const safeId = window.UTILS.sanitizeHTML(currentOutlookData.id || 'N/A');

    const content = `
      <div class="outlook-meta" style="margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border-primary);">
        <p><strong>Issued:</strong> ${formattedTime}</p>
        <p><strong>Product ID:</strong> ${safeId}</p>
      </div>
      <div class="outlook-text">
        <pre style="white-space: pre-wrap; font-family: 'Courier New', monospace; font-size: 0.85rem; line-height: 1.5; background: var(--bg-body); padding: 1rem; border-radius: 8px; overflow-x: auto; max-height: 60vh; overflow-y: auto;">${safeText}</pre>
      </div>
    `;

    modalTitle.textContent = 'Hazardous Weather Outlook - NWS Atlanta (FFC)';
    modalBody.innerHTML = content;

    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
    document.getElementById('outlookModalClose')?.focus();
  }

  /**
   * Close HWO outlook modal (uses UTILS.closeModal)
   */
  function closeOutlookModal() {
    window.UTILS.closeModal('outlookModal');
  }

  /**
   * Open alert details modal (uses UTILS.openAlertModal)
   */
  function openAlertModal(alertData) {
    openAlertId = alertData.id || (alertData.properties && alertData.properties.id) || null;
    window.UTILS.openAlertModal(alertData, 'alertModal');
  }

  /**
   * Close alert modal (uses UTILS.closeModal)
   */
  function closeAlertModal() {
    openAlertId = null;
    window.UTILS.closeModal('alertModal');
  }

  /**
   * Initialize dashboard modals
   */
  function initDashboardModals() {
    // Initialize outlook modal
    const outlookModal = document.getElementById('outlookModal');
    if (outlookModal) {
      outlookModal.addEventListener('click', (e) => {
        if (e.target.id === 'outlookModal') closeOutlookModal();
      });

      const outlookCloseBtn = document.getElementById('outlookModalClose');
      if (outlookCloseBtn) outlookCloseBtn.addEventListener('click', closeOutlookModal);
    }

    // Initialize alert modal
    const alertModal = document.getElementById('alertModal');
    if (alertModal) {
      alertModal.addEventListener('click', (e) => {
        if (e.target.id === 'alertModal') closeAlertModal();
      });

      const alertCloseBtn = document.getElementById('modalClose');
      if (alertCloseBtn) alertCloseBtn.addEventListener('click', closeAlertModal);
    }

    // Escape key handler for both modals
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (outlookModal && outlookModal.classList.contains('active')) {
          closeOutlookModal();
        }
        if (alertModal && alertModal.classList.contains('active')) {
          closeAlertModal();
        }
      }
    });
  }

  /**
   * Format an ISO expiry timestamp as absolute time + relative offset
   * e.g. "5:45 PM EST (in 18 min)" or "5:45 PM EST (expired)"
   * @param {string} isoString - ISO 8601 expiry timestamp
   * @returns {string}
   */
  function formatRelativeExpiry(isoString) {
    if (!isoString) return 'Unknown';
    const expires = new Date(isoString);
    const diffMin = Math.round((expires - Date.now()) / 60000);

    const absTime = expires.toLocaleString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short'
    });

    if (diffMin <= 0) return `${absTime} (expired)`;
    if (diffMin < 60) return `${absTime} (in ${diffMin} min)`;
    const h = Math.floor(diffMin / 60);
    const m = diffMin % 60;
    return `${absTime} (in ${m === 0 ? `${h}h` : `${h}h ${m}m`})`;
  }

  /**
   * Classify an NWS event name into one of the three dashboard buckets.
   * Warning wins over watch; everything else (advisories, statements, ...) is
   * 'advisory'. Single source of truth for counts, filtering and card styling.
   * @param {string} event - properties.event, e.g. "Tornado Warning"
   * @returns {'warning'|'watch'|'advisory'}
   */
  function getAlertType(event) {
    const e = (event || '').toLowerCase();
    if (e.includes('warning')) return 'warning';
    if (e.includes('watch')) return 'watch';
    return 'advisory';
  }

  /** "a" / "a and b" / "a, b and c" */
  function joinList(items, conjunction) {
    if (items.length <= 1) return items.join('');
    if (items.length === 2) return `${items[0]} ${conjunction} ${items[1]}`;
    return `${items.slice(0, -1).join(', ')} ${conjunction} ${items[items.length - 1]}`;
  }

  /**
   * Empty-state HTML for when the type filter hides every alert that the
   * county filter let through. Always says how many alerts are hidden so
   * "No warnings" can never be misread as "all clear".
   */
  function buildTypeFilterEmptyHtml(counts) {
    const visible = ALERT_TYPES.filter(t => activeTypeFilter.has(t.key)).map(t => t.plural.toLowerCase());
    const scope = activeCountyFilter.size > 0 ? 'for the selected counties' : 'in the NWS Atlanta (FFC) area';
    const headline = visible.length === 0
      ? 'No alert types selected.'
      : `No active ${joinList(visible, 'or')} ${scope}.`;
    const n = counts.total;
    const other = visible.length === 0 ? '' : 'other ';
    const detail = `${n} ${other}${n === 1 ? 'alert is' : 'alerts are'} hidden by the type filter.`;
    return `<p class="no-alerts center"><strong>${headline}</strong><br><small>${detail}</small></p>`;
  }

  /**
   * Update the Warnings / Watches / Advisories toggle row in the status bar.
   * The buttons are created once and then updated in place (never rebuilt), so a
   * keyboard user's focus survives the re-render that each toggle triggers.
   * Counts come from the county-filtered set, before the type filter.
   * @param {{warnings: number, watches: number, advisories: number, shown?: number, total?: number}} counts
   */
  function updateAlertCountSummary(counts) {
    const el = document.getElementById('alert-count-summary');
    if (!el) return;
    const showCounts = (counts.warnings + counts.watches + counts.advisories) > 0;

    if (el.querySelectorAll('.alert-type-toggle').length !== ALERT_TYPES.length) {
      while (el.firstChild) el.removeChild(el.firstChild);
      ALERT_TYPES.forEach(t => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'alert-type-toggle';
        btn.dataset.type = t.key;
        const shape = document.createElement('span');
        shape.className = `legend-shape legend-shape--triangle ${t.colorClass}`;
        shape.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.className = 'alert-type-label';
        btn.append(shape, label);
        el.appendChild(btn);
      });
    }

    ALERT_TYPES.forEach(t => {
      const btn = el.querySelector(`.alert-type-toggle[data-type="${t.key}"]`);
      const label = btn && btn.querySelector('.alert-type-label');
      if (!btn || !label) return;
      const n = counts[t.countKey];
      const word = showCounts && n === 1 ? t.singular : t.plural;
      label.textContent = showCounts ? `${n} ${word}` : word;
      btn.setAttribute('aria-pressed', String(activeTypeFilter.has(t.key)));
    });

    updateAlertFilterNote(counts);
  }

  /**
   * Show/hide the "Hiding ... — showing X of Y" note under the filters.
   * Visible whenever ANY type is toggled off (even if nothing is currently
   * hidden), because the next refresh could bring in an alert of a hidden type.
   */
  function updateAlertFilterNote(counts) {
    const note = document.getElementById('alert-filter-note');
    if (!note) return;
    const hiddenTypes = ALERT_TYPES.filter(t => !activeTypeFilter.has(t.key));
    if (hiddenTypes.length === 0) {
      note.hidden = true;
      return;
    }
    let text = note.querySelector('.alert-filter-text');
    if (!text) {
      note.textContent = '';
      text = document.createElement('span');
      text.className = 'alert-filter-text';
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'alert-filter-reset';
      reset.textContent = 'Show all';
      note.append(text, ' ', reset);
    }
    const total = counts.total || 0;
    const shown = counts.shown || 0;
    text.textContent = `Hiding ${joinList(hiddenTypes.map(t => t.plural), 'and')} — showing ${shown} of ${total} ${total === 1 ? 'alert' : 'alerts'}.`;
    note.hidden = false;
  }

  /**
   * One areaDesc entry as a lowercase county name. Split zones carry a
   * direction or Inland/Coastal in front of the county (all 18 Georgia ones,
   * checked against api.weather.gov/zones 2026-11-06); a county name itself
   * never starts with one of these words.
   */
  const ZONE_PREFIX = /^(?:north|south|east|west|northern|southern|eastern|western|northeastern|northwestern|southeastern|southwestern|central|inland|coastal)\s+/;
  function areaNameToCounty(name) {
    return name.trim().toLowerCase().replace(ZONE_PREFIX, '');
  }

  /**
   * Render all alerts for dashboard
   * Filters to show only NWS Peachtree City (FFC) alerts
   * Handles both "NWS Peachtree City" and "NWS Peachtree City GA" sender names
   * @returns {Object} - {html: string, severity: 'red'|'yellow'|'blue'|'green', counts: Object}
   */
  function renderAllAlerts(data) {
    // Checked on every draw, against the server's clock where we know it,
    // so an alert never stays on screen past its expiry, even when the last
    // refresh failed and these are the alerts from an earlier answer.
    const nowMs = Date.now() + alertClockOffset;
    const features = (data.features || []).filter(f => {
      const p = f.properties;
      // Filter for NWS Peachtree City/FFC alerts (includes both zone and county-based alerts)
      return p.senderName?.includes('NWS Peachtree City') && !isAlertExpired(f, nowMs);
    });

    // Deduplicate by ID
    const uniqueFeatures = [];
    const seenIds = new Set();

    features.forEach(f => {
      const id = f.id || f.properties?.id;
      if (id && seenIds.has(id)) return;
      if (id) seenIds.add(id);
      uniqueFeatures.push(f);
    });

    // Apply county filter if active. Four layers, weakest-to-strongest
    // guarantee, checked in order of cheapness:
    //   1. geocode.UGC vs GAC  — matches county-based warnings (UGC IS a GAC code)
    //   2. geocode.UGC vs GAZ  — matches zone-based advisories/watches directly,
    //      using the real per-county forecast-zone code(s) from ffcCountyData
    //      (a county can have more than one zone, e.g. Fulton N/S)
    //   3. geocode.SAME        — SAME is meant to always carry county FIPS
    //      regardless of product type; used as a second cross-check
    //   4. areaDesc text — NWS's own human-readable "Areas:" county list.
    //      Always fully populated on every alert regardless of product type,
    //      because forecasters write it directly into the product. Kept as a
    //      final fallback for the handful of counties where a GAZ code isn't
    //      yet on file (data/*-counties.json ships an empty `gaz` array for
    //      those rather than a guessed value). Zone products name split
    //      zones ("North Fulton", "Coastal Chatham", "Western Charlton"), so
    //      areaNameToCounty() drops that leading part before comparing.
    const activeSameCodes = activeCountyFilter.size > 0
      ? new Set([...activeCountyFilter].map(code => ffcCountyData[code]?.same).filter(Boolean))
      : null;
    const activeGazCodes = activeCountyFilter.size > 0
      ? new Set([...activeCountyFilter].flatMap(code => ffcCountyData[code]?.gaz || []))
      : null;
    const activeCountyNames = activeCountyFilter.size > 0
      ? new Set([...activeCountyFilter].map(code => (ffcCounties[code] || '').toLowerCase()))
      : null;
    const countyFeatures = activeCountyFilter.size > 0
      ? uniqueFeatures.filter(f => {
          const p = f.properties || {};
          const geocode = p.geocode || {};
          const ugc = geocode.UGC || [];
          const ugcMatch = ugc.some(code => activeCountyFilter.has(code));
          const gazMatch = ugc.some(code => activeGazCodes.has(code));
          const sameMatch = (geocode.SAME || []).some(code => activeSameCodes.has(code));
          const areaMatch = (p.areaDesc || '')
            .split(';')
            .map(name => areaNameToCounty(name))
            .some(name => activeCountyNames.has(name));
          return ugcMatch || gazMatch || sameMatch || areaMatch;
        })
      : uniqueFeatures;

    // Nothing active (after the county filter): nothing to count or hide.
    if (countyFeatures.length === 0) {
      const msg = activeCountyFilter.size > 0
        ? '<strong>No active alerts for the selected counties.</strong>'
        : '<strong>No active alerts in NWS Atlanta (FFC) area.</strong>';
      return {
        html: `<p class="no-alerts center">${msg}</p>`,
        severity: 'green',
        counts: { warnings: 0, watches: 0, advisories: 0, shown: 0, total: 0 }
      };
    }

    // Count and rank severity from the county-filtered set BEFORE the type
    // filter: counts stay true when a type is hidden, and the header color
    // keeps reflecting the real worst alert (hiding Warnings must not turn a
    // red header yellow). Priority: warning (red) > watch (yellow) > other (blue).
    let warningCount = 0;
    let watchCount = 0;
    let advisoryCount = 0;
    countyFeatures.forEach(f => {
      const kind = getAlertType(f.properties?.event);
      if (kind === 'warning') warningCount++;
      else if (kind === 'watch') watchCount++;
      else advisoryCount++;
    });
    const highestSeverity = warningCount > 0 ? 'red' : watchCount > 0 ? 'yellow' : 'blue';

    // Type filter (toggled by the user in the status bar)
    const displayFeatures = countyFeatures.filter(f => activeTypeFilter.has(getAlertType(f.properties?.event)));
    const counts = {
      warnings: warningCount,
      watches: watchCount,
      advisories: advisoryCount,
      shown: displayFeatures.length,
      total: countyFeatures.length
    };

    if (displayFeatures.length === 0) {
      return { html: buildTypeFilterEmptyHtml(counts), severity: highestSeverity, counts };
    }

    const html = displayFeatures.map((f, index) => {
      alertDataCache[index] = f;
      const p = f.properties;
      const kind = getAlertType(p.event);
      const isWarning = kind === 'warning';
      const isWatch = kind === 'watch';
      const type = isWarning ? 'WARNING' : isWatch ? 'WATCH' : 'ALERT';
      const colorClass = isWarning ? 'alert-warning' : isWatch ? 'alert-watch' : 'alert-other';

      const rawDesc = p.description || '';
      const truncatedDesc = rawDesc.length > 200 ? rawDesc.substring(0, 200) + '...' : rawDesc;
      const shortDesc = sanitizeHTML(truncatedDesc);
      const headline = sanitizeHTML(p.headline || p.event);
      const areaDesc = sanitizeHTML(p.areaDesc);

      return `
        <div class="alert-item ${colorClass}"
             data-alert-index="${index}"
             role="button"
             tabindex="0"
             aria-label="Click for full alert details">
          <div class="alert-header">${headline} <strong class="status-pill">${type}</strong></div>
          <div class="alert-description">${shortDesc}</div>
          <div class="alert-meta">
            <small><strong>Areas:</strong> ${areaDesc}<br><strong>Expires:</strong> ${formatRelativeExpiry(p.expires)}</small>
          </div>
          <div class="alert-more">Click for full details →</div>
        </div>`;
    }).join('');

    return { html, severity: highestSeverity, counts };
  }

  /**
   * Attach click handlers to alert items
   */
  function attachAlertClickHandlers() {
    const container = document.getElementById('alerts-container');
    if (!container) return;

    const alertItems = container.querySelectorAll('.alert-item');
    alertItems.forEach(item => {
      item.addEventListener('click', () => {
        const index = item.getAttribute('data-alert-index');
        if (alertDataCache[index]) {
          openAlertModal(alertDataCache[index]);
        }
      });

      item.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          const index = item.getAttribute('data-alert-index');
          if (alertDataCache[index]) {
            openAlertModal(alertDataCache[index]);
          }
        }
      });
    });
  }

  /**
   * Show when NWS last answered, and flag it when that is too long ago.
   * The time is when NWS answered (the snapshot's fetchedAt), not the redraw
   * time: a filter click, a saved copy or a shared snapshot must not make
   * old data look fresh.
   * @param {string} elementId
   * @param {number} fetchedAt - ms since epoch, on this device's clock
   * @param {number} interval - refresh interval in ms
   * @param {string} status - 'ok', or 'stale' when the snapshot says NWS is failing
   */
  function stampFreshness(elementId, fetchedAt, interval, status = 'ok') {
    const el = document.getElementById(elementId);
    if (!el || !fetchedAt) return;
    const stale = Date.now() - fetchedAt > STALE_AFTER_TICKS * interval;
    const prefix = !stale ? 'Updated: '
      : status === 'stale' ? '⚠ NWS not responding. Last update: '
      : '⚠ Not updated since: ';
    window.UTILS.updateTimestampElement(elementId, prefix, new Date(fetchedAt));
    el.classList.toggle('is-stale', stale);
  }

  function updateAlertsTimestamp() {
    stampFreshness('alert-last-update', lastAlertFetchAt, CACHE_TTL.ALERTS, lastAlertStatus);
  }

  /**
   * Update alert card header color based on severity
   * @param {string} severity - 'red'|'yellow'|'blue'|'green'
   */
  function updateAlertHeaderColor(severity) {
    const header = document.querySelector('#active-alerts .card-header');
    if (!header) return;

    // Remove all color classes
    header.classList.remove('card-header--red', 'card-header--yellow', 'card-header--blue', 'card-header--green');

    // Apply new color class based on severity ('neutral' = plain navy:
    // nothing to signal, e.g. data we can't vouch for)
    if (severity !== 'neutral') header.classList.add(`card-header--${severity}`);

    console.log(`[Dashboard] Alert header color set to ${severity}`);
  }

  /** The notice shown above (or instead of) alerts that aren't fresh. */
  function alertNoticeHtml(state, fetchedAt, hasAlerts) {
    const time = formatClock(fetchedAt);
    const lead = state === 'stale'
      ? `⚠ Alert data is out of date (last update ${time}).`
      : `⚠ Alert data is unavailable (last update ${time}).`;
    const more = hasAlerts
      ? 'These are the last alerts we received, minus any that have expired. There may be others.'
      : 'There may be active alerts not shown here.';
    return `
        <div class="callout warning alert-data-notice">
          <p class="center">
            <strong>${lead}</strong><br>
            ${more} Check <a href="https://www.weather.gov/ffc/" target="_blank" rel="noopener noreferrer">NWS Atlanta</a> or <a href="https://alerts.weather.gov/" target="_blank" rel="noopener noreferrer">alerts.weather.gov</a> for current alerts.
          </p>
        </div>`;
  }

  /**
   * Draw the alerts (and header colour and counts) from lastAlertData.
   * Also used after a failed refresh, on a filter click, when the tab comes
   * back into view, and by a timer when an alert expires or the data turns
   * stale, so what is on screen always matches its age.
   */
  function drawAlerts() {
    const container = document.getElementById('alerts-container');
    const loading = document.getElementById('alerts-loading');
    if (!container || !lastAlertData) return;
    if (loading) loading.style.display = 'none';
    const state = dataState(lastAlertFetchAt, CACHE_TTL.ALERTS, NWS_API.MAX_AGE.ALERTS);
    const result = renderAllAlerts(lastAlertData);
    if (state === 'fresh') {
      container.innerHTML = result.html;
      updateAlertHeaderColor(result.severity);
    } else if (result.counts.total === 0) {
      // Never "No active alerts" (or a green header) on data that isn't fresh.
      container.innerHTML = alertNoticeHtml(state, lastAlertFetchAt, false);
      updateAlertHeaderColor('neutral');
    } else {
      container.innerHTML = alertNoticeHtml(state, lastAlertFetchAt, true) + result.html;
      updateAlertHeaderColor(result.severity);
    }
    updateAlertCountSummary(result.counts);
    attachAlertClickHandlers();
    updateAlertsTimestamp();
    closeAlertModalIfGone();
    announce('alerts', state, lastAlertFetchAt);
    scheduleAlertRedraw();
  }

  /**
   * The alert open in the details modal has expired or NWS dropped it:
   * close the modal and say why, so nobody acts on a dead alert.
   */
  function closeAlertModalIfGone() {
    const modal = document.getElementById('alertModal');
    if (!openAlertId || !modal || !modal.classList.contains('active')) return;
    const nowMs = Date.now() + alertClockOffset;
    const live = (lastAlertData.features || []).some(f => (f.id || (f.properties && f.properties.id)) === openAlertId && !isAlertExpired(f, nowMs));
    if (live) return;
    closeAlertModal();
    const el = document.getElementById('weather-data-status');
    if (el) el.textContent = 'The alert you had open has expired or was removed by NWS.';
  }

  /**
   * Milliseconds until the next alert on file expires (null if none will).
   * Exported for scripts/test_snapshot_client.js.
   */
  function nextExpiryDelay(features, nowMs) {
    let soonest = Infinity;
    (features || []).forEach(f => {
      const t = Date.parse(f && f.properties && f.properties.expires);
      if (Number.isFinite(t) && t > nowMs && t < soonest) soonest = t;
    });
    return soonest === Infinity ? null : soonest - nowMs;
  }

  /**
   * Milliseconds until what is on screen must change by itself: the next
   * alert expiry, or the data turning stale or unavailable. Null if never.
   */
  function nextRedrawDelay(features, fetchedAt, interval, maxAge, nowMs, clockOffset = 0) {
    const times = [];
    const expiry = features ? nextExpiryDelay(features, nowMs + clockOffset) : null;
    if (expiry !== null) times.push(expiry);
    [fetchedAt + STALE_AFTER_TICKS * interval, fetchedAt + maxAge].forEach(t => {
      if (fetchedAt && t > nowMs) times.push(t - nowMs + 1);
    });
    return times.length ? Math.min(...times) : null;
  }

  // Redraws are otherwise tied to refreshes (a minute apart, several while
  // backing off). These one-shot timers redraw at the moment an alert
  // expires or the data turns stale; a hidden tab's timers are throttled,
  // so the page also redraws as soon as it is shown (redrawAll).
  let alertRedrawTimer = null;
  let hwoRedrawTimer = null;
  function setRedrawTimer(current, delay, fn) {
    clearTimeout(current);
    // setTimeout can't wait longer than ~24.8 days; nothing here lives that long
    if (delay === null || delay > 2147483000) return null;
    return setTimeout(fn, delay + 250);
  }
  function scheduleAlertRedraw() {
    alertRedrawTimer = setRedrawTimer(alertRedrawTimer, nextRedrawDelay(
      lastAlertData && lastAlertData.features, lastAlertFetchAt, CACHE_TTL.ALERTS,
      NWS_API.MAX_AGE.ALERTS, Date.now(), alertClockOffset), drawAlerts);
  }
  function scheduleHwoRedraw() {
    hwoRedrawTimer = setRedrawTimer(hwoRedrawTimer, nextRedrawDelay(
      null, lastHwoFetchAt, CACHE_TTL.HWO, NWS_API.MAX_AGE.HWO, Date.now()), drawHwo);
  }

  /** Redraw both cards from what is in memory (no network). */
  function redrawAll() {
    if (lastAlertData) drawAlerts();
    if (currentOutlookData) drawHwo();
  }

  /**
   * Take a new result for a feed unless it is older than what is on screen.
   * @returns {boolean} true if it was taken
   */
  function acceptResult(feedName, result) {
    if (feedName === 'alerts') {
      if (isOlderResult('alerts', result, lastAlertResult)) return false;
      lastAlertResult = result;
      lastAlertData = result.data;
      lastAlertFetchAt = result.fetchedAt;
      lastAlertStatus = result.status;
      alertClockOffset = result.clockOffset || 0;
      return true;
    }
    if (isOlderResult('hwo', result, lastHwoResult)) return false;
    lastHwoResult = result;
    currentOutlookData = result.data;
    lastHwoFetchAt = result.fetchedAt;
    lastHwoStatus = result.status;
    return true;
  }

  /**
   * Load and display alerts
   * Updates both alert content and card header color based on highest severity
   * @param {boolean} force - true on the refresh timers: always ask. false on
   *   page load: a copy received under a minute ago (by this or another tab) is fine.
   * @returns {Promise<boolean>} true when the refresh got an answer
   */
  async function loadAlerts(force = false) {
    const feed = feeds.alerts;
    const container = document.getElementById('alerts-container');
    const loading = document.getElementById('alerts-loading');

    if (!container || !loading) return false;
    if (feed.inFlight) return false;
    feed.inFlight = true;

    try {
      let result = force ? null : alertsCache.get();
      if (!result || !validAlertsData(result.data)) {
        result = await getFeed(feed, !!lastAlertData);
      }
      if (acceptResult('alerts', result)) alertsCache.set(result);
      drawAlerts();
      return true;

    } catch (err) {
      console.error('[Dashboard] Alerts load error:', err);
      loading.style.display = 'none';
      if (lastAlertData) {
        // Keep the alerts already on screen, minus any that have expired
        // since, under a notice once they are no longer fresh.
        drawAlerts();
        return false;
      }
      container.innerHTML = `
        <div class="callout warning">
          <p class="center">
            <strong>⚠ Alert data is unavailable right now.</strong><br>
            There may be active alerts not shown here. Check <a href="https://www.weather.gov/ffc/" target="_blank" rel="noopener noreferrer">NWS Atlanta</a> or <a href="https://alerts.weather.gov/" target="_blank" rel="noopener noreferrer">alerts.weather.gov</a> for current alerts.
          </p>
        </div>
      `;
      updateAlertHeaderColor('neutral');
      announce('alerts', 'unavailable', 0);
      return false;
    } finally {
      feed.inFlight = false;
    }
  }

  /**
   * Draw the Spotter Activation card from the HWO in memory, by its age:
   * fresh as usual; stale under a notice (and never a green header);
   * unavailable as a notice with a link to the NWS outlook.
   */
  function drawHwo() {
    if (!currentOutlookData) return;
    const state = dataState(lastHwoFetchAt, CACHE_TTL.HWO, NWS_API.MAX_AGE.HWO);
    const header = document.getElementById('activation-header');
    if (state === 'unavailable') {
      displayError(`The latest outlook we have is from ${formatClock(lastHwoFetchAt)}, too old to rely on.`);
      if (header) header.className = 'card-header';
    } else {
      const activationInfo = parseSpotterActivation(currentOutlookData.productText);
      displayActivationStatus(activationInfo, currentOutlookData.issuanceTime);
      if (state === 'stale') {
        const container = document.getElementById('activation-container');
        if (container && activationInfo.level === 'green') {
          // "No activation" on old data is not a green light: a neutral
          // item instead of the green "No Spotter Activation" one. Red and
          // yellow stay as they are (erring toward caution).
          container.innerHTML = `
          <div class="alert-item outlook-trigger"
               role="button"
               tabindex="0"
               aria-label="Click to view full hazardous weather outlook">
            <div class="alert-header">Spotter activation status not confirmed</div>
            <div class="alert-description">
              <p>The last outlook we received did not call for spotter activation, but it may have been updated since. Always report any severe weather you observe.</p>
              ${activationInfo.fullText ? `<p><strong>Spotter Information Statement:</strong><br>${sanitizeHTML(activationInfo.fullText)}</p>` : ''}
            </div>
            <div class="alert-meta">
              <p><strong>Outlook Issued:</strong> ${new Date(currentOutlookData.issuanceTime).toLocaleString()}</p>
            </div>
            <div class="alert-more">Click to view full outlook →</div>
          </div>`;
          const trigger = container.querySelector('.outlook-trigger');
          if (trigger) {
            trigger.addEventListener('click', openOutlookModal);
            trigger.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openOutlookModal(); }
            });
          }
        }
        if (container) {
          container.insertAdjacentHTML('afterbegin', `
          <div class="callout warning alert-data-notice">
            <p class="center"><strong>⚠ Outlook data is out of date (last update ${formatClock(lastHwoFetchAt)}).</strong><br>
            Check the <a href="${NWS_HWO_URL}" target="_blank" rel="noopener noreferrer">NWS Atlanta Hazardous Weather Outlook</a> for the current status.</p>
          </div>`);
        }
        if (header && activationInfo.level === 'green') header.className = 'card-header';
      }
    }
    hideLoading();
    updateTimestamp();
    announce('hwo', state, lastHwoFetchAt);
    scheduleHwoRedraw();
  }

  /**
   * Load and display dashboard (spotter activation status from the HWO)
   * @param {boolean} force - true on the refresh timers: always ask.
   * @returns {Promise<boolean>} true when the refresh got an answer
   */
  async function loadDashboard(force = false) {
    const feed = feeds.hwo;
    if (feed.inFlight) return false;
    feed.inFlight = true;

    try {
      let result = force ? null : dashboardCache.get();
      if (!result || !validHwoData(result.data)) {
        result = await getFeed(feed, !!currentOutlookData);
      }
      if (acceptResult('hwo', result)) dashboardCache.set(result);
      drawHwo();
      return true;

    } catch (err) {
      console.error('[Dashboard] Load error:', err);
      hideLoading();
      if (currentOutlookData) {
        // A failed refresh must not replace a status that is already
        // showing, but it is redrawn by age (stale/unavailable notices).
        drawHwo();
        return false;
      }
      displayError('The Hazardous Weather Outlook is unavailable right now.');
      const header = document.getElementById('activation-header');
      if (header) header.className = 'card-header';
      announce('hwo', 'unavailable', 0);
      return false;
    } finally {
      feed.inFlight = false;
    }
  }

  /**
   * Hide loading skeletons
   */
  function hideLoading() {
    const loadingElements = document.querySelectorAll('.skeleton-loader');
    loadingElements.forEach(elem => {
      elem.style.display = 'none';
    });
  }

  /**
   * Update timestamp display (uses UTILS.updateTimestampElement)
   */
  function updateTimestamp() {
    stampFreshness('dashboard-last-update', lastHwoFetchAt, CACHE_TTL.HWO, lastHwoStatus);
  }

  const NWS_HWO_URL = 'https://forecast.weather.gov/product.php?site=FFC&issuedby=FFC&product=HWO';

  /**
   * Spotter Activation card when there is no outlook to rely on
   */
  function displayError(message) {
    const container = document.getElementById('activation-container');
    if (container) {
      container.innerHTML = `
        <div class="callout callout-danger">
          <p><strong>⚠ Spotter activation status unavailable.</strong> ${message}</p>
          <p>Check the <a href="${NWS_HWO_URL}" target="_blank" rel="noopener noreferrer">NWS Atlanta Hazardous Weather Outlook</a> or the <a href="https://www.weather.gov/ffc/" target="_blank" rel="noopener noreferrer">NWS Atlanta website</a> directly.</p>
        </div>
      `;
    }
  }

  // ========================================================================
  // COUNTY FILTER
  // ========================================================================

  /**
   * Load FFC county codes from JSON
   * File format: { "CountyName": { "gac": "GAC111", "same": "013111", "gaz": ["GAZ054"] }, ... }
   */
  async function loadFFCCounties() {
    try {
      const resp = await fetch('data/ffc-counties.json');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      ffcCounties = {};
      ffcCountiesReverse = {};
      ffcCountyData = {};
      Object.entries(data).forEach(([name, codes]) => {
        ffcCounties[codes.gac] = name;
        ffcCountiesReverse[name.toLowerCase()] = codes.gac;
        ffcCountyData[codes.gac] = codes;
      });
      console.log(`[County Filter] Loaded ${Object.keys(ffcCounties).length} FFC counties`);
    } catch (e) {
      console.error('[County Filter] Failed to load county data:', e);
    }
  }

  /**
   * Get the token currently being typed (text after the last comma)
   */
  function getCurrentToken(value) {
    const parts = value.split(',');
    return parts[parts.length - 1].trim();
  }

  /**
   * Show autocomplete suggestions for the current token
   */
  function showAutocomplete(inputValue) {
    const token = getCurrentToken(inputValue);
    const list = document.getElementById('county-autocomplete-list');
    if (!list) return;

    if (token.length < 3 || Object.keys(ffcCounties).length === 0) {
      list.hidden = true;
      list.innerHTML = '';
      return;
    }

    const tokenLower = token.toLowerCase();
    const matches = Object.entries(ffcCounties)
      .filter(([, name]) => name.toLowerCase().startsWith(tokenLower))
      .sort(([, a], [, b]) => a.localeCompare(b));

    if (matches.length === 0) {
      list.hidden = true;
      list.innerHTML = '';
      return;
    }

    list.innerHTML = matches
      .map(([code, name]) =>
        `<li role="option" data-code="${code}" data-name="${name}" tabindex="-1">${name}</li>`
      )
      .join('');
    // Position below the input wrap (fixed, escapes overflow:hidden on .card)
    const wrap = document.getElementById('county-filter-wrap');
    if (wrap) {
      const rect = wrap.getBoundingClientRect();
      list.style.top   = `${rect.bottom + 4}px`;
      list.style.left  = `${rect.left}px`;
      list.style.width = `${rect.width}px`;
    }
    list.hidden = false;

    list.querySelectorAll('li').forEach(li => {
      li.addEventListener('mousedown', e => {
        e.preventDefault(); // prevent blur firing before click
        selectSuggestion(li.dataset.name);
      });
      li.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); selectSuggestion(li.dataset.name); }
        if (e.key === 'ArrowDown') { e.preventDefault(); (li.nextElementSibling || li).focus(); }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (li.previousElementSibling) li.previousElementSibling.focus();
          else document.getElementById('county-filter-input')?.focus();
        }
        if (e.key === 'Escape') {
          closeAutocomplete();
          document.getElementById('county-filter-input')?.focus();
        }
      });
    });
  }

  /**
   * Replace the current token in the input with the selected county name
   */
  function selectSuggestion(name) {
    const input = document.getElementById('county-filter-input');
    if (!input) return;

    const parts = input.value.split(',').map(p => p.trim()).filter(Boolean);
    if (parts.length === 0) {
      input.value = name + ', ';
    } else {
      parts[parts.length - 1] = name;
      input.value = parts.join(', ') + ', ';
    }

    closeAutocomplete();
    input.focus();
    const len = input.value.length;
    input.setSelectionRange(len, len);
    validateAndFilter(input.value);
    updateClearButton(input.value);
  }

  /**
   * Hide the autocomplete dropdown
   */
  function closeAutocomplete() {
    const list = document.getElementById('county-autocomplete-list');
    if (list) { list.hidden = true; list.innerHTML = ''; }
  }

  /**
   * Toggle the clear button visibility based on input content
   */
  function updateClearButton(value) {
    const btn = document.getElementById('county-filter-clear');
    if (btn) btn.hidden = !value.trim();
  }

  /**
   * Validate all typed tokens, update error state, and apply the filter
   * Error logic:
   *   - Committed tokens (followed by a comma) must exactly match a county name
   *   - Last token (still being typed) only errors if it has 3+ chars and NO autocomplete matches
   */
  function validateAndFilter(inputValue) {
    const wrap = document.getElementById('county-filter-wrap');
    const tokens = inputValue.split(',').map(t => t.trim()).filter(Boolean);

    if (tokens.length === 0) {
      activeCountyFilter.clear();
      if (wrap) wrap.classList.remove('has-error');
      reRenderAlerts();
      return;
    }

    const newFilter = new Set();
    let hasError = false;
    const rawParts = inputValue.split(',');
    const lastPartIsComplete = rawParts[rawParts.length - 1].trim() === '' ||
                               inputValue.trimEnd().endsWith(',');

    tokens.forEach((token, i) => {
      const isLast = i === tokens.length - 1;
      const code = ffcCountiesReverse[token.toLowerCase()];

      if (code) {
        newFilter.add(code);
      } else if (!isLast || lastPartIsComplete) {
        // Committed token that doesn't match → error
        hasError = true;
      } else {
        // Last token still being typed — only error if no partial matches exist
        const hasPartialMatch = token.length >= 3 &&
          !Object.values(ffcCounties).some(name =>
            name.toLowerCase().startsWith(token.toLowerCase())
          );
        if (hasPartialMatch) hasError = true;
      }
    });

    if (wrap) wrap.classList.toggle('has-error', hasError);

    // If every token is still an unresolved-but-valid prefix (nothing
    // committed/selected yet), newFilter is empty with no error. Don't
    // overwrite activeCountyFilter in that case — without this guard, typing
    // a partial county name (e.g. "Fayet") silently clears whatever filter
    // was active and the alert list reverts to showing everything statewide,
    // with no error indicator that the filter isn't actually applied. Keep
    // showing whatever was already filtered until a token resolves.
    if (newFilter.size === 0 && !hasError && tokens.length > 0) {
      reRenderAlerts();
      return;
    }

    activeCountyFilter = newFilter;
    reRenderAlerts();
  }

  /**
   * Re-render the alerts container from cached data (used when filter changes)
   */
  function reRenderAlerts() {
    // Through drawAlerts, so a filter click follows the same freshness rules
    if (lastAlertData) drawAlerts(); // else loadAlerts() applies the filter when it runs
  }

  /**
   * Re-apply filters after a toggle. Uses the data already in memory, so it
   * never waits on (or triggers) a fetch; falls back to a load only if nothing
   * has loaded yet, so a click is never a no-op.
   */
  function refreshAlertView() {
    if (lastAlertData) reRenderAlerts();
    else loadAlerts();
  }

  /** Mirror activeTypeFilter onto the toggle buttons' aria-pressed state. */
  function syncTypeToggles() {
    document.querySelectorAll('#alert-count-summary .alert-type-toggle').forEach(btn => {
      btn.setAttribute('aria-pressed', String(activeTypeFilter.has(btn.dataset.type)));
    });
  }

  /**
   * Wire the Warnings / Watches / Advisories toggles and the "Show all" link.
   * Uses delegation on persistent containers; the type filter is intentionally
   * not saved to localStorage (see ALERT_TYPES note above).
   */
  function initAlertTypeFilter() {
    const summary = document.getElementById('alert-count-summary');
    const note = document.getElementById('alert-filter-note');
    if (!summary) return;

    summary.addEventListener('click', e => {
      const btn = e.target.closest('.alert-type-toggle');
      if (!btn) return;
      const type = btn.dataset.type;
      if (activeTypeFilter.has(type)) activeTypeFilter.delete(type);
      else activeTypeFilter.add(type);
      syncTypeToggles();
      refreshAlertView();
    });

    if (note) {
      note.addEventListener('click', e => {
        if (!e.target.closest('.alert-filter-reset')) return;
        ALERT_TYPES.forEach(t => activeTypeFilter.add(t.key));
        syncTypeToggles();
        refreshAlertView();
        // The note (and its button) just hid itself; keep keyboard focus on the row.
        summary.querySelector('.alert-type-toggle')?.focus();
      });
    }
  }

  /**
   * Initialize the county filter search box and restore any saved filter
   */
  function initCountyFilter() {
    const input = document.getElementById('county-filter-input');
    const clearBtn = document.getElementById('county-filter-clear');
    const list = document.getElementById('county-autocomplete-list');
    if (!input) return;

    // Move dropdown to <body> so position:fixed is relative to the viewport,
    // not the nearest backdrop-filter ancestor (.card has backdrop-filter: blur).
    if (list && list.parentElement !== document.body) {
      document.body.appendChild(list);
    }

    // Not restored (2026-11-06): like the type toggles, the county filter
    // starts empty on every page load. A county saved from an earlier net
    // turned the card green ("No active alerts for the selected counties")
    // while a warning was up elsewhere in the area. Drop any value older
    // versions saved.
    try { localStorage.removeItem('county-filter'); } catch (e) { /* storage blocked */ }

    input.addEventListener('input', () => {
      const val = input.value;
      updateClearButton(val);
      showAutocomplete(val);
      validateAndFilter(val);
    });

    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        list?.querySelector('li')?.focus();
      }
      if (e.key === 'Escape') closeAutocomplete();
      if (e.key === 'Enter') closeAutocomplete();
    });

    clearBtn?.addEventListener('click', () => {
      input.value = '';
      activeCountyFilter.clear();
      const wrap = document.getElementById('county-filter-wrap');
      if (wrap) wrap.classList.remove('has-error');
      closeAutocomplete();
      updateClearButton('');
      localStorage.removeItem('county-filter');
      reRenderAlerts();
      input.focus();
    });

    // Close dropdown on outside click — check both the filter bar and the list
    // (list is appended to <body> so it's no longer inside #county-filter-bar in DOM)
    document.addEventListener('click', e => {
      const inBar  = e.target.closest('#county-filter-bar');
      const inList = e.target.closest('#county-autocomplete-list');
      if (!inBar && !inList) closeAutocomplete();
    });
  }

  /**
   * Initialize dashboard (called from index.html via loader.js auto-detection)
   */
  function initDashboard() {
    console.log('[Dashboard] Initializing...');

    initDashboardModals();

    const firstLoad = async () => {
      await loadFFCCounties();
      initCountyFilter();
      initAlertTypeFilter();
      await Promise.all([runFeed(feeds.hwo, false), runFeed(feeds.alerts, false)]);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', firstLoad);
    } else {
      firstLoad();
    }

    document.addEventListener('visibilitychange', refreshIfDue);
    window.addEventListener('online', refreshIfDue);
    window.addEventListener('focus', refreshIfDue);
  }

  /**
   * Refresh one feed, then book its next refresh. Each feed runs on its own
   * setTimeout chain (alerts about every minute, the HWO about every two),
   * jittered, and backing off when refreshes fail. Every refresh asks again
   * (force): the timers once used the saved copy, found one a few hundred ms
   * short of expiring and skipped the fetch, so alerts really refreshed every
   * 10 minutes and the HWO every 30.
   * A hidden tab skips its turn (browsers throttle them anyway); it catches
   * up through refreshIfDue the moment the tab is shown.
   */
  /**
   * Back on the tab, or back online: first redraw from memory (alerts that
   * expired, or data that went stale, while the tab's timers were
   * throttled), then refresh anything that is due now instead of waiting
   * out the rest of an interval. The refresh goes through the same
   * schedule, so it never skips a back-off.
   */
  function refreshIfDue(event) {
    if (document.hidden) return;
    // Not on a plain window focus: a full redraw there could drop keyboard
    // focus inside the alert list, and timers run while the tab is visible.
    if (!event || event.type !== 'focus') redrawAll();
    Object.values(feeds).forEach(feed => {
      if (Date.now() >= feed.nextDueAt) runFeed(feed, true);
    });
  }

  async function runFeed(feed, force) {
    if (feed.running) return;           // one chain per feed, never two
    feed.running = true;
    clearTimeout(feed.timer);
    feed.nextDueAt = Infinity;
    const load = feed === feeds.alerts ? loadAlerts : loadDashboard;
    let ok = false;
    try {
      ok = await load(force);
    } finally {
      feed.failures = ok ? 0 : feed.failures + 1;
      // Never before the snapshot's Retry-After.
      const delay = Math.max(nextDelay(feed.interval, feed.failures, feed.maxBackoff), feed.retryAfterUntil - Date.now());
      feed.nextDueAt = Date.now() + delay;
      clearTimeout(feed.timer);
      feed.timer = setTimeout(() => {
        if (document.hidden) return;      // refreshIfDue picks it up when shown
        runFeed(feed, true);
      }, delay);
      feed.running = false;
    }
  }

  // ========================================================================
  // AUTO-INITIALIZATION
  // ========================================================================

  /**
   * Auto-detect and initialize dashboard if on dashboard page
   */
  function autoInit() {
    // Check if we're on the dashboard page by looking for dashboard-specific elements
    const isDashboardPage = document.getElementById('activation-container') &&
                           document.getElementById('alerts-container') &&
                           document.getElementById('outlookModal');

    if (isDashboardPage) {
      console.log('[NWS API] Dashboard page detected, auto-initializing...');
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initDashboard);
      } else {
        initDashboard();
      }
    }
  }

  // Run auto-initialization
  autoInit();

  // ========================================================================
  // EXPORTS
  // ========================================================================

  // Expose API as global object
  window.NWSAPI = {
    // Utilities
    fetchJSONWithTimeout,

    // API Functions (direct NWS requests, used only as the fallback)
    fetchAlerts,
    fetchHazardousOutlook,
    fetchSnapshot,
    parseSpotterActivation,   // also run by scripts/test_activation.js

    // Pure helpers, run by scripts/test_snapshot_client.js
    _test: {
      jittered, nextDelay, isAlertExpired, shouldFallBack, fallbackDelay, parseRetryAfter, getFeed, fetchSnapshot,
      renderAllAlerts, nextExpiryDelay, nextRedrawDelay, dataState, isOlderResult, acceptResult,
      drawAlerts, drawHwo, refreshIfDue, openAlertModal, loadAlerts, feeds,
      state: () => ({ lastAlertResult, lastHwoResult, openAlertId, alertRedrawTimer, hwoRedrawTimer })
    },

    // Dashboard Functions
    initDashboard,
    openOutlookModal,
    closeOutlookModal
  };

  console.log('[NWS API] Module loaded successfully');

})();
