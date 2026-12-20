/*
 * ──────────────────────────────────────────────────────────────
 * File:   scripts.js
 * Author: Georgia SKYWARN Development Team
 * Purpose: Consolidated JavaScript for Georgia SKYWARN website
 *          - XSS sanitization wrapper (sanitizeHTML)
 *          - Page last-updated date display
 *          - Repeater search functionality (repeaters.html)
 *          - Repeater data rendering from JSON (repeaters.html)
 *          - Repeater detail modal (repeaters.html)
 *          - CHIRP and RT Systems CSV export (repeaters.html)
 *          - Repeater validation dashboard (repeater-audit.html)
 *          - Page navigation toggle (mobile, all pages)
 *          - What to Report modals (spotters.html)
 * NOTE: NWS alert fetching is handled by nws-api.js
 * NOTE: Header/footer/navigation injection is handled by components.js
 * Change-log:
 *   • 2026-10-25 (b) – Every repeaters.json fetch uses cache: 'no-cache',
 *     so a data change shows on the next page load; that replaces the
 *     old-name (rflinks/iplinks) mapping in fetchRepeaterData(). Detail
 *     modal heading "Links to Other Repeaters" is now "Repeater Linking"
 *   • 2026-10-25 – repeaters.json fields renamed for what they hold, not how
 *     they travel: rflinks → repeaterLinks (gains linkMethod "allstar", for
 *     Covington 146.925- reaching the hub over AllStar), iplinks →
 *     userAccess. fetchRepeaterData() maps the old names from a cached
 *     copy. Detail modal headings: "Links to Other Repeaters" (was "Radio
 *     Linking"), "Connect from the Internet" (was "Internet Linking")
 *   • 2026-06-30 – Code review cleanup:
 *     - Removed dead renderWeatherStationRow()/renderWeatherStations()
 *       (weather-stations feature was removed from repeaters.html in
 *       Jan 2026; data/weather-stations.json no longer exists)
 *     - Extracted tagToBadgeClass() helper, replacing 3 duplicated
 *       tag→badge-class if/else chains (renderRepeaterRow, openRepeaterModal,
 *       tagsToBadges) with a single source of truth
 *   • 2026-01-09 – Standardized modal header color classes
 *     - Unified color classes: --red, --yellow, --blue, --green
 *     - Warnings: red, Watches: yellow, Other alerts: blue
 *     - Fixed bug where watches were incorrectly showing red
 *     - Now consistent with HWO activation colors
 *   • 2026-01-09 – Major restructuring: dashboard.html → index.html
 *     - Removed renderWarningsOnly() function (no longer needed)
 *     - Updated initAlerts() to always show all alert types
 *     - Removed page detection for old index.html warnings-only view
 *     - Dashboard initialization now handled by nws-api.js auto-detection
 *   • 2026-01-09 – Added dynamic repeater validation date display
 *     - Fetches Last-Modified header from data/repeaters.json
 *     - Displays formatted date (e.g., "January 9th, 2026") on repeaters.html
 *     - Auto-updates when repeaters.json file is modified
 *   • 2026-01-02 – Security fixes: URL sanitization, tone sanitization
 *   • 2025-12-06 – Created consolidated script file to replace
 *     inline scripts across all pages
 *   • 2025-12-06 – Security & performance review fixes:
 *     - Added XSS sanitization for alert content
 *     - Added localStorage error handling
 *     - Pre-computed FFC zones constant
 *     - Debounced scroll events
 *     - Added interval cleanup on page unload
 *     - Consolidated alert fetching logic
 *   • 2025-12-06 – Fixed repeater search functionality:
 *     - Moved inline search script to external file (CSP compliance)
 *     - Added repeater search and clear button functionality
 *     - Includes Ctrl/Cmd+K keyboard shortcut for search focus
 * ──────────────────────────────────────────────────────────────
 */

(function () {
  'use strict';

  // ========================================================================
  // NOTE: Theme toggle is now handled in header.js / components.js
  // ========================================================================

  // ========================================================================
  // SECURITY: XSS SANITIZATION (local wrapper for UTILS)
  // ========================================================================

  /**
   * Sanitizes HTML content to prevent XSS attacks
   * Uses UTILS.sanitizeHTML with newline conversion enabled
   * @param {string} str - The string to sanitize
   * @returns {string} - HTML-safe string with newlines as <br>
   */
  function sanitizeHTML(str) {
    return window.UTILS.sanitizeHTML(str, true);
  }

  // ========================================================================
  // PAGE LAST-UPDATED DATE (all pages)
  // ========================================================================
  // Cloudflare Pages sends no Last-Modified header, so the dates come from
  // data/page-dates.json, which the pre-commit hook keeps current (see
  // scripts/update_page_dates.py). Keyed by file name: /about -> about.html.
  let pageDatesPromise = null;
  function loadPageDates() {
    if (!pageDatesPromise) {
      pageDatesPromise = fetch('/data/page-dates.json', { cache: 'no-cache' })
        .then(response => {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        });
    }
    return pageDatesPromise;
  }

  /** "2026-11-01" -> "November 1st, 2026" */
  function formatPageDate(isoDate) {
    const [year, month, day] = isoDate.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    const formatted = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    }).format(date);
    const suffix = ['th', 'st', 'nd', 'rd'][
      (day % 100 > 10 && day % 100 < 14) ? 0 : (day % 10 < 4) ? day % 10 : 0
    ];
    return formatted.replace(/\d+/, `${day}${suffix}`);
  }

  async function updatePageLastUpdated() {
    const dateElement = document.getElementById('page-last-updated');
    if (!dateElement) return;

    // No date is better than a vague or wrong one: hide the line if it fails.
    const line = document.getElementById('page-last-updated-date');
    try {
      const dates = await loadPageDates();
      const file = (window.location.pathname.replace(/^\//, '').replace(/\.html$/, '') || 'index') + '.html';
      if (!dates[file]) throw new Error('no date for ' + file);
      dateElement.textContent = formatPageDate(dates[file]);
    } catch (error) {
      console.error('Error loading page last-updated date:', error);
      if (line) line.hidden = true;
    }
  }

  updatePageLastUpdated();

  // ========================================================================
  // NOTE: Footer injection is now handled in footer.js
  // ========================================================================

  // ========================================================================
  // NOTE: Site navigation toggle is now handled in header.js
  // ========================================================================

  // ========================================================================
  // NOTE: Back-to-top button is now handled in header.js
  // ========================================================================

  // ========================================================================
  // PAGE-SPECIFIC INITIALIZATION
  // ========================================================================

  // Detect which page we're on for repeater functionality
  const currentPage = window.UTILS.getCurrentPage();

  // Note: Dashboard page (index.html) initialization is handled by nws-api.js
  // which auto-detects dashboard elements and initializes HWO + alerts

  // ========================================================================
  // REPEATER SEARCH FUNCTIONALITY (repeaters.html only)
  // ========================================================================
  if (currentPage === 'repeaters.html') {
    const searchInput = document.getElementById('repeater-search-input');
    const clearButton = document.getElementById('clear-search');
    const resultsCount = document.getElementById('search-results');

    if (searchInput) {
      function performSearch() {
        let searchTerm = searchInput.value.toLowerCase().trim().replace(/\s+/g, ' ');
        // "node 684141" / "node684141" -> "684141"; "684 141" -> "684141"
        searchTerm = searchTerm.replace(/^node\s*(?=\d)/, '');
        if (/^\d[\d ]*$/.test(searchTerm)) searchTerm = searchTerm.replace(/ /g, '');
        let visibleCount = 0;

        // Query rows dynamically to include JSON-loaded content and badges
        const tables = document.querySelectorAll('.table-card .repeater-table tbody');
        const allRows = Array.from(tables).flatMap(tbody =>
          Array.from(tbody.querySelectorAll('tr'))
        );

        allRows.forEach(row => {
          // Get all text content including badges
          const text = (row.textContent + ' ' + (row.dataset.search || '')).toLowerCase().replace(/\s+/g, ' ');
          const matches = text.includes(searchTerm);

          if (matches) {
            row.classList.remove('hidden');
            visibleCount++;
          } else {
            row.classList.add('hidden');
          }
        });

        // While searching, hide a table card with no matching rows
        document.querySelectorAll('.table-card').forEach(card => {
          const rows = card.querySelectorAll('.repeater-table tbody tr');
          const anyMatch = Array.from(rows).some(r => !r.classList.contains('hidden'));
          card.hidden = searchTerm !== '' && !anyMatch;
        });

        // Update results count
        if (searchTerm === '') {
          resultsCount.textContent = '';
        } else if (visibleCount === 0) {
          resultsCount.textContent = '⚠️ No repeaters found matching your search.';
          resultsCount.style.color = 'var(--accent-red)';
        } else if (visibleCount === allRows.length) {
          resultsCount.textContent = `✅ Showing all ${visibleCount} repeaters.`;
          resultsCount.style.color = 'var(--text-secondary)';
        } else {
          resultsCount.textContent = `✅ Found ${visibleCount} of ${allRows.length} repeaters.`;
          resultsCount.style.color = 'var(--accent-green)';
        }

        // Show/hide clear button based on search input
        if (clearButton) {
          clearButton.hidden = searchTerm.length === 0;
        }
      }

      function clearSearch() {
        searchInput.value = '';
        performSearch();
        searchInput.focus();
      }

      // Event listeners
      searchInput.addEventListener('input', performSearch);
      searchInput.addEventListener('search', performSearch); // Triggered by ESC or clear button in browser
      if (clearButton) {
        clearButton.addEventListener('click', clearSearch);
      }

      // Keyboard shortcut: Ctrl/Cmd + K to focus search
      document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
          e.preventDefault();
          searchInput.focus();
          searchInput.select();
        }
      });
    }
  }

  // ========================================================================
  // REPEATER DATA RENDERING (JSON-based)
  // ========================================================================

  /**
   * Fetches repeater data from merged JSON file
   * @returns {Promise<Array>} - Array of repeater objects
   */
  async function fetchRepeaterData() {
    try {
      // no-cache: always ask the server whether the file changed (a 304 when
      // it hasn't). The host sends no Cache-Control, so browsers otherwise
      // keep it for a guessed day or two and show old repeater data.
      const response = await fetch('data/repeaters.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error('Failed to load repeaters.json');
      return await response.json();
    } catch (error) {
      console.error(`Error loading repeater data: ${error}`);
      return [];
    }
  }

  /**
   * Updates the repeater validation date display from data/page-dates.json
   * (the date data/repeaters.json last changed). Hidden if it can't be read,
   * rather than guessing a date.
   */
  async function updateRepeaterValidationDate() {
    const dateElement = document.getElementById('repeater-last-updated');
    if (!dateElement) return;

    try {
      const dates = await loadPageDates();
      if (!dates['data/repeaters.json']) throw new Error('no date for data/repeaters.json');
      dateElement.textContent = formatPageDate(dates['data/repeaters.json']);
    } catch (error) {
      console.error('Error loading repeater validation date:', error);
      const heading = document.getElementById('repeater-validation-date');
      if (heading) heading.hidden = true;
    }
  }

  /**
   * Maps a repeater network tag (e.g. "WX4PTC System") to its badge CSS class.
   * Single source of truth — used by the repeater table, the detail modal,
   * and the repeater-validation dashboard so badge colors always match.
   * @param {string} tag - Network tag from repeater.tags
   * @returns {string} - Badge CSS class
   */
  function tagToBadgeClass(tag) {
    const tagLower = tag.toLowerCase();
    if (tagLower === 'wx4ema' || tagLower === 'wx4ema system') return 'badge-wx4ema';
    if (tagLower === 'wx4ptc' || tagLower === 'wx4ptc system') return 'badge-wx4ptc';
    if (tagLower === 'peach state' || tagLower === 'peach state intertie') return 'badge-peach-state';
    if (tagLower === 'cherry blossom' || tagLower === 'cherry blossom intertie') return 'badge-cherry-blossom';
    if (tagLower === 'se linked repeater') return 'badge-se-linked';
    return 'badge';
  }

  /**
   * Location helpers. repeaters.json stores location as an object:
   *   { "city": "Jasper", "county": "Pickens", "site": "Biskey Mtn" }   (site optional)
   * These are the single place that turns it into display strings, so every
   * table/modal/export/map label stays consistent.
   *   formatLocation  — full label: "Biskey Mtn (Jasper)" or just "Jasper"
   *   shortLocation   — compact label (site if present, else city) for map
   *                     labels and radio-memory names where space is tight
   *   locationCounty  — county name, or '' if missing
   */
  function formatLocation(repeater) {
    const loc = (repeater && repeater.location) || {};
    if (!loc.city) return '';
    return loc.site ? `${loc.site} (${loc.city})` : loc.city;
  }

  function shortLocation(repeater) {
    const loc = (repeater && repeater.location) || {};
    return loc.site || loc.city || '';
  }

  function locationCounty(repeater) {
    const loc = (repeater && repeater.location) || {};
    return loc.county || '';
  }

  /**
   * Reduces a repeater's multi-source validation object (repeaterbook/owner/club)
   * to a single tier for display. Single source of truth — used by the detail
   * modal badge and the repeater-validation dashboard stats/table so the tiering
   * rule can't drift between the two.
   * @param {Object} repeater - Repeater object from JSON
   * @returns {{count: number, label: string, colorVar: string, symbol: string}}
   */
  function getValidationTier(repeater) {
    const v = repeater.validation || {};
    const count = ['repeaterbook', 'owner', 'club'].filter(k => v[k] === true).length;
    if (count === 3) {
      return { count, label: 'Fully Validated', colorVar: 'var(--accent-blue)', symbol: '✓' };
    }
    if (count === 2) {
      return { count, label: 'Validated', colorVar: 'var(--accent-green)', symbol: '✓' };
    }
    if (count === 1) {
      return { count, label: 'Partially Validated', colorVar: 'var(--accent-yellow)', symbol: '◐' };
    }
    return { count, label: 'Not Validated', colorVar: 'var(--accent-red)', symbol: '✗' };
  }

  /**
   * Builds the RF-link graph across every repeater and computes, for each
   * one, its Tier and Role relative to the WX4PTC hub (W4PSZ-444.600+).
   * Derived entirely from `repeaterLinks` — never hand-tagged — so it can't drift
   * the way the `SE Linked Repeater`/`Peach State Intertie` tags once did.
   *
   * Tier = hop-distance from the hub (a same-site "direct" companion link
   * costs 0 hops, since it's the same physical system, not a real network
   * hop; an "rf" or "allstar" link costs 1 hop):
   *   Hub       = W4PSZ-444.600+ itself (and anything direct-companioned
   *               to it)
   *   Primary   = 1 hop from the hub
   *   Secondary = 2+ hops from the hub
   *   Standalone = has network tags/repeaterLinks but no path reaches the hub —
   *                a red flag that a repeaterLinks edge is missing from the data
   *                (see the "linked stays linked" rule below), not that the
   *                repeater doesn't belong on the map.
   *
   * Role is independent of Tier, based on in-degree in the graph:
   *   Relay = one or more other repeaters' repeaterLinks connect through this one
   *   Spoke = a pure leaf; nothing links through it
   * ("Relay" rather than "Hub" specifically to avoid colliding with "Hub"
   * already meaning the WX4PTC root everywhere else on the site.)
   *
   * Keys nodes by the compound (callsign, frequency) pair — not frequency
   * alone — since frequency reuse across unrelated Georgia repeaters (e.g.
   * two different repeaters both on 147.135) is normal and would otherwise
   * cause false graph edges.
   *
   * @param {Array<Object>} allRepeaters - Full repeater array from JSON
   * @returns {Map<string, {tier: string, role: string, depth: number|null, parentId: string|null, childIds: string[]}>}
   *          Keyed by repeater.id. Only repeaters with tags, repeaterLinks, or
   *          linked===true are included (plain untagged county-only
   *          repeaters aren't part of any network and are omitted).
   */
  function computeNetworkStatus(allRepeaters) {
    // Compound (callsign, frequency) -> repeater, used to resolve each
    // repeaterLinks entry's linksToCall/linksToFreq to the record it points at.
    const byKey = new Map();
    allRepeaters.forEach(r => byKey.set(`${r.callsign}|${r.frequency}`, r));

    // Undirected weighted adjacency: direct (same-site companion) = 0,
    // rf or allstar (a real hop) = 1. Built from both ends, so a one-sided repeaterLinks
    // entry (missing its reciprocal) still connects the graph.
    const adjacency = new Map();
    allRepeaters.forEach(r => adjacency.set(r.id, []));
    allRepeaters.forEach(r => {
      (r.repeaterLinks || []).forEach(link => {
        const target = byKey.get(`${link.linksToCall}|${link.linksToFreq}`);
        if (!target || target.id === r.id) return;
        const weight = link.linkMethod === 'direct' ? 0 : 1;
        adjacency.get(r.id).push({ id: target.id, weight, linkType: link.linkType, linkMethod: link.linkMethod });
        adjacency.get(target.id).push({ id: r.id, weight, linkType: link.linkType, linkMethod: link.linkMethod });
      });
    });

    // 0-1 BFS (deque-based) from the hub, so a 0-weight companion edge
    // never gets a longer path than a direct one just because of queue order.
    // W4PSZ-444.600+ is the sole hub root. KN4YZ-444.675+ (Tyrone) is a
    // backup/net-control repeater that links TO the hub via its own
    // repeaterLinks entry — it is not itself a hub root (per PSI's own diagram
    // at peachstateintertie.com/diagram.html, everything converges on
    // 444.600, not 444.675).
    const hubIds = allRepeaters
      .filter(r => r.callsign === 'W4PSZ' && r.frequency === '444.600+')
      .map(r => r.id);

    const depth = new Map();
    const parentId = new Map();
    const parentEdgeWeight = new Map(); // 0 = same-site companion edge to parent, 1 = a real rf hop
    const parentEdgeMeta = new Map(); // {linkType, linkMethod} of the edge to parent, for drawing
    const deque = [];
    hubIds.forEach(id => { depth.set(id, 0); deque.push(id); });
    let head = 0;
    while (head < deque.length) {
      const cur = deque[head++];
      const d = depth.get(cur);
      adjacency.get(cur).forEach(({ id: nextId, weight, linkType, linkMethod }) => {
        const nd = d + weight;
        if (!depth.has(nextId) || nd < depth.get(nextId)) {
          depth.set(nextId, nd);
          parentId.set(nextId, cur);
          parentEdgeWeight.set(nextId, weight);
          parentEdgeMeta.set(nextId, { linkType, linkMethod });
          if (weight === 0) {
            // 0-cost edge: splice it in at the current front of the REMAINING
            // queue (index `head`), not absolute index 0 — a plain unshift()
            // would shift every already-processed index and desync `head`,
            // silently dropping/reordering nodes reached through it.
            deque.splice(head, 0, nextId);
          } else {
            deque.push(nextId);
          }
        }
      });
    }

    // Role: does anything else's shortest path run through this node?
    const childIds = new Map(allRepeaters.map(r => [r.id, []]));
    parentId.forEach((p, child) => { childIds.get(p).push(child); });

    const status = new Map();
    allRepeaters.forEach(r => {
      const isParticipant = depth.has(r.id) || r.linked === true ||
        (r.tags && r.tags.length > 0) || (r.repeaterLinks && r.repeaterLinks.length > 0);
      if (!isParticipant) return;

      const d = depth.has(r.id) ? depth.get(r.id) : null;
      let tier;
      if (d === 0) tier = 'Hub';
      else if (d === 1) tier = 'Primary';
      else if (d !== null) tier = 'Secondary';
      else tier = 'Standalone';

      const role = (childIds.get(r.id) || []).length > 0 ? 'Relay' : 'Spoke';

      const edgeMeta = parentEdgeMeta.get(r.id) || null;
      status.set(r.id, {
        tier,
        role,
        depth: d,
        parentId: parentId.get(r.id) || null,
        childIds: childIds.get(r.id) || [],
        viaCompanion: parentEdgeWeight.get(r.id) === 0,
        parentLinkType: edgeMeta ? edgeMeta.linkType : null
      });
    });

    return status;
  }

  /**
   * Renders a repeater table row with new multi-column structure
   * @param {Object} repeater - Repeater object from JSON
   * @returns {string} - HTML table row
   */
  function renderRepeaterRow(repeater) {
    const toneDisplay = repeater.tone || 'None';

    // Build tags array including County Only for non-linked
    let allTags = [];

    // Add County Only badge for non-linked repeaters
    if (!repeater.linked) {
      allTags.push('<span class="badge-county-only">County Only</span>');
    }

    // Add network tags
    if (repeater.tags && repeater.tags.length > 0) {
      repeater.tags.forEach(tag => {
        const badgeClass = tagToBadgeClass(tag);
        allTags.push(`<span class="${badgeClass}">${sanitizeHTML(tag)}</span>`);
      });
    }

    const tags = allTags.length > 0 ? `<div class="tags-container">${allTags.join('')}</div>` : '—';

    // Internet Access - show system names as badges with indigo color
    const accessBadges = (repeater.userAccess && repeater.userAccess.length > 0)
      ? `<div class="tags-container">${repeater.userAccess.map(link => `<span class="badge-iplink">${sanitizeHTML(link.system)}</span>`).join('')}</div>`
      : '—';

    // Repeater Links - list callsigns
    const linkedCalls = (repeater.repeaterLinks && repeater.repeaterLinks.length > 0)
      ? repeater.repeaterLinks.map(link => sanitizeHTML(link.linksToCall)).join(', ')
      : '—';

    const countyDisplay = locationCounty(repeater) ? sanitizeHTML(locationCounty(repeater)) : '—';

    // Hidden search index (not shown): details that live only in the detail
    // modal, so the search box can find them. See performSearch().
    const searchIndex = [
      repeater.clubName,
      ...(repeater.userAccess || []).map(u => [u.system, u.node || u.extension, u.callsign].filter(Boolean).join(' '))
    ].filter(Boolean).join(' ');

    return `
      <tr class="repeater-row" data-repeater-id="${sanitizeHTML(repeater.id)}" data-search="${sanitizeHTML(searchIndex)}">
        <td>
          <strong>${sanitizeHTML(formatLocation(repeater))}</strong><br>
          <span style="color: var(--text-secondary); font-size: 0.9rem;">${sanitizeHTML(repeater.callsign)}</span>
        </td>
        <td class="center">
          <strong>${sanitizeHTML(repeater.frequency)}</strong><br>
          <span style="font-size: 0.9rem;">${sanitizeHTML(toneDisplay)}</span>
        </td>
        <td class="center">${countyDisplay}</td>
        <td class="center">${tags}</td>
        <td class="center">${accessBadges}</td>
        <td class="center" style="font-size: 0.9rem;">${linkedCalls}</td>
      </tr>`;
  }

  /**
   * Renders all repeaters for repeaters.html (filters by 'linked' attribute)
   */
  async function renderAllRepeaters() {
    const allRepeaters = await fetchRepeaterData();

    // Store globally for modal access
    window.repeatersData = allRepeaters;

    // Render linked repeaters
    const linkedContainer = document.getElementById('linked-repeaters-tbody');
    if (linkedContainer) {
      const linked = allRepeaters
        .filter(r => r.linked === true && r.active !== false)
        .sort((a, b) => {
          const aIsWX4PTC = (a.tags && a.tags.includes('WX4PTC System')) ? 0 : 1;
          const bIsWX4PTC = (b.tags && b.tags.includes('WX4PTC System')) ? 0 : 1;
          return aIsWX4PTC - bIsWX4PTC;
        });
      linkedContainer.innerHTML = linked.length > 0
        ? linked.map(r => renderRepeaterRow(r)).join('')
        : '<tr><td colspan="6">No linked repeaters available.</td></tr>';
    }

    // Render non-linked repeaters
    const nonLinkedContainer = document.getElementById('nonlinked-repeaters-tbody');
    if (nonLinkedContainer) {
      const nonLinked = allRepeaters.filter(r => r.linked === false && r.active !== false);
      nonLinkedContainer.innerHTML = nonLinked.length > 0
        ? nonLinked.map(r => renderRepeaterRow(r)).join('')
        : '<tr><td colspan="6">No county-only repeaters available.</td></tr>';
    }

    // Set up modal click handlers for all repeater rows
    setupRepeaterModalHandlers();
  }

  // ========================================================================
  // REPEATER DETAIL MODAL FUNCTIONALITY
  // ========================================================================

  /**
   * Opens the repeater detail modal with full information
   * @param {string} repeaterId - The repeater ID to display
   */
  function openRepeaterModal(repeaterId) {
    const repeater = window.repeatersData.find(r => r.id === repeaterId);
    if (!repeater) {
      console.error('Repeater not found:', repeaterId);
      return;
    }

    const modal = document.getElementById('repeaterDetailModal');
    const modalBody = document.getElementById('repeaterDetailBody');
    const modalTitle = document.getElementById('repeaterModalTitle');

    modalTitle.textContent = `${formatLocation(repeater)} - ${repeater.frequency}`;

    // Build modal content
    let html = '';

    // Status messages at top
    html += '<div style="margin-bottom: 1.5rem;">';
    if (repeater.linked) {
      html += '<p style="color: var(--accent-green); font-weight: 700; font-size: 1.1rem;">📡 On demand linking to GA SKYWARN linked repeater system</p>';
    } else {
      html += '<p style="color: var(--accent-orange); font-weight: 700; font-size: 1.1rem;">🏛️ County SKYWARN Only</p>';
    }
    const tier = getValidationTier(repeater);
    html += `<p style="color: ${tier.colorVar}; font-weight: 700;">${tier.symbol} ${tier.label}</p>`;
    html += '</div>';

    // Tags as badges
    if (repeater.tags && repeater.tags.length > 0) {
      html += '<div style="margin-bottom: 1.5rem;">';
      repeater.tags.forEach(tag => {
        const badgeClass = tagToBadgeClass(tag);
        html += `<span class="${badgeClass}">${sanitizeHTML(tag)}</span>`;
      });
      html += '</div>';
    }

    // Basic Info
    html += `
      <div class="detail-section">
        <h3>Basic Information</h3>
        <div class="detail-grid">
          <div class="detail-label">Callsign:</div>
          <div class="detail-value">${sanitizeHTML(repeater.callsign)}</div>
          <div class="detail-label">Location:</div>
          <div class="detail-value">${sanitizeHTML(formatLocation(repeater))}</div>
          <div class="detail-label">County:</div>
          <div class="detail-value">${sanitizeHTML(locationCounty(repeater) || '—')}</div>
          <div class="detail-label">Frequency:</div>
          <div class="detail-value">${sanitizeHTML(repeater.frequency)}</div>
          <div class="detail-label">Tone:</div>
          <div class="detail-value">${sanitizeHTML(repeater.tone || 'None')}</div>`;

    if (repeater.clubName && repeater.clubUrl) {
      html += `
          <div class="detail-label">Sponsor Club:</div>
          <div class="detail-value"><a href="${window.UTILS.sanitizeURL(repeater.clubUrl)}" target="_blank" rel="noopener noreferrer">${sanitizeHTML(repeater.clubName)} →</a></div>`;
    } else if (repeater.clubName) {
      html += `
          <div class="detail-label">Sponsor Club:</div>
          <div class="detail-value">${sanitizeHTML(repeater.clubName)}</div>`;
    }

    html += `
        </div>
      </div>`;

    // Description
    html += `
      <div class="detail-section">
        <h3>Description</h3>
        <p>${sanitizeHTML(repeater.description)}</p>
      </div>`;

    // Ways for one person to get on this repeater (userAccess)
    if (repeater.userAccess && repeater.userAccess.length > 0) {
      html += '<div class="detail-section">';
      html += '<h3>Connect from the Internet</h3>';
      html += '<div class="table-wrapper">';
      html += '<table class="repeater-table" style="width: 100%;">';
      html += `
        <thead>
          <tr>
            <th>System</th>
            <th>Node/Extension</th>
            <th>Callsign</th>
            <th>Connection</th>
          </tr>
        </thead>
        <tbody>`;

      repeater.userAccess.forEach(link => {
        const nodeInfo = link.node ? `Node ${link.node}` :
                        link.extension ? `Ext ${link.extension}` : '—';
        const callsign = link.callsign || '—';

        // Generate clickable URL for AllStar and EchoLink
        let linkUrl = '';
        if (link.system && link.node) {
          const systemLower = link.system.toLowerCase();
          if (systemLower === 'allstar') {
            linkUrl = 'https://stats.allstarlink.org/stats/' + link.node;
          } else if (systemLower === 'echolink') {
            linkUrl = 'https://www.repeaterbook.com/repeaters/echolink/node_status.php?node=' + link.node + '&type=search';
          }
        }

        const dataAttr = linkUrl ? ` data-iplink-url="${linkUrl}"` : '';
        const clickableClass = linkUrl ? ' class="clickable-row iplink-row"' : '';

        html += `
          <tr${clickableClass}${dataAttr}>
            <td>${sanitizeHTML(link.system)}${linkUrl ? ' <span class="external-link-icon">↗</span>' : ''}</td>
            <td class="center">${sanitizeHTML(nodeInfo)}</td>
            <td class="center">${sanitizeHTML(callsign)}</td>
            <td class="center">${sanitizeHTML(link.connectionType)}</td>
          </tr>`;
      });

      html += '</tbody></table></div></div>';
    }

    // Repeater Linking (repeaterLinks; linkMethod rf, direct or allstar)
    if (repeater.repeaterLinks && repeater.repeaterLinks.length > 0) {
      html += '<div class="detail-section">';
      html += '<h3>Repeater Linking</h3>';
      html += '<div class="table-wrapper">';
      html += '<table class="repeater-table" style="width: 100%;">';
      html += `
        <thead>
          <tr>
            <th>Callsign</th>
            <th>Location</th>
            <th>Frequency</th>
            <th>Link Type</th>
            <th>Method</th>
          </tr>
        </thead>
        <tbody>`;

      repeater.repeaterLinks.forEach(link => {
        html += `
          <tr>
            <td class="center">${sanitizeHTML(link.linksToCall)}</td>
            <td>${sanitizeHTML(link.linksToLoc)}</td>
            <td class="center">${sanitizeHTML(link.linksToFreq)}</td>
            <td class="center">${sanitizeHTML(link.linkType)}</td>
            <td class="center">${sanitizeHTML(link.linkMethod)}</td>
          </tr>`;
      });

      html += '</tbody></table></div></div>';
    }

    // Photo URL
    if (repeater.picUrl) {
      html += `
        <div class="detail-section">
          <h3>Station Photos</h3>
          <p><a href="${window.UTILS.sanitizeURL(repeater.picUrl)}" target="_blank" rel="noopener noreferrer">📷 View Photos →</a></p>
        </div>`;
    }

    modalBody.innerHTML = html;
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  /**
   * Sets up modal handlers for repeater detail popup
   */
  function setupRepeaterModalHandlers() {
    const modal = document.getElementById('repeaterDetailModal');
    if (!modal) return;

    const closeBtn = document.getElementById('repeaterDetailClose');

    // Close button
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        modal.classList.remove('open');
        modal.setAttribute('aria-hidden', 'true');
      });
    }

    // Click outside modal to close
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        modal.classList.remove('open');
        modal.setAttribute('aria-hidden', 'true');
      }
    });

    // Handle clicks on IP link rows (AllStar, EchoLink)
    modal.addEventListener('click', (e) => {
      const row = e.target.closest('.iplink-row');
      if (row) {
        const url = row.getAttribute('data-iplink-url');
        if (url) {
          e.stopPropagation();
          window.open(url, '_blank');
        }
      }
    });

    // Escape key to close
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal.classList.contains('open')) {
        modal.classList.remove('open');
        modal.setAttribute('aria-hidden', 'true');
      }
    });

    // Add click handlers to all repeater rows
    document.querySelectorAll('.repeater-row').forEach(row => {
      row.addEventListener('click', () => {
        const repeaterId = row.getAttribute('data-repeater-id');
        openRepeaterModal(repeaterId);
      });
    });
  }

  // ========================================================================
  // CHIRP CSV EXPORT FUNCTIONALITY
  // ========================================================================

  /**
   * Parses frequency string to extract components for CHIRP CSV
   * @param {string} freqStr - Frequency string like "444.600+" or "145.210-"
   * @returns {Object} - { frequency, duplex, offset }
   */
  function parseFrequency(freqStr) {
    if (!freqStr) return { frequency: '', duplex: '', offset: '0.000000' };

    // Extract duplex direction (last character)
    const lastChar = freqStr.slice(-1);
    const duplex = (lastChar === '+' || lastChar === '-') ? lastChar : '';

    // Extract base frequency (remove duplex character)
    const freqNum = duplex ? freqStr.slice(0, -1) : freqStr;
    const frequency = parseFloat(freqNum);

    // Determine offset based on band
    let offset = '0.000000';
    if (duplex) {
      if (frequency >= 144 && frequency < 148) {
        offset = '0.600000'; // 2 meter band
      } else if (frequency >= 222 && frequency < 225) {
        offset = '1.600000'; // 1.25 meter band
      } else if (frequency >= 420 && frequency < 450) {
        offset = '5.000000'; // 70 cm band
      } else if (frequency >= 50 && frequency < 54) {
        offset = '0.500000'; // 6 meter band
      }
    }

    return {
      frequency: frequency.toFixed(6),
      duplex: duplex,
      offset: offset
    };
  }

  /**
   * Reads a repeater's access tone. The JSON has one field, the tone the
   * repeater needs to hear, so the radio files only ENCODE it (CHIRP "Tone",
   * RT Systems "Tone"): tone squelch would mute the radio on a repeater that
   * doesn't send the tone back (2026-11-06 review).
   * @param {string} toneStr - "77.0 Hz", "D411 DCS", or null
   * @returns {{kind: 'ctcss', freq: string}|{kind: 'dcs', code: string}|null}
   *   null when there is no usable tone; the caller leaves that repeater out
   *   rather than guess one.
   */
  function parseToneSetting(toneStr) {
    if (!toneStr) return null;
    const dcs = toneStr.match(/^\s*D?(\d{3})\s*DCS\b/i) || toneStr.match(/^\s*D(\d{3})\b/i);
    if (dcs) return { kind: 'dcs', code: dcs[1] };
    const hz = toneStr.match(/^\s*(\d{2,3}\.\d)\s*(?:Hz)?\s*$/i);
    return hz ? { kind: 'ctcss', freq: hz[1] } : null;
  }

  /**
   * One CSV field: quoted when it holds a comma, quote or newline, so a
   * comment like "Atlanta - WX4PTC System, SE Linked Repeater" stays one column.
   */
  function csvField(value) {
    const s = value == null ? '' : String(value);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  /**
   * The linked, active repeaters a radio file can program, in file order.
   * Ones without a usable tone are left out and logged.
   */
  function exportableRepeaters(allRepeaters) {
    return allRepeaters
      .filter(r => r.linked === true && r.active !== false)
      .filter(r => {
        if (parseToneSetting(r.tone)) return true;
        console.warn(`[CSV] Left out ${r.callsign} ${r.frequency}: no usable tone (${r.tone})`);
        return false;
      });
  }

  /**
   * Converts repeater object to CHIRP CSV row
   * @param {Object} repeater - Repeater object from JSON
   * @param {number} index - Row index for Location column
   * @returns {string} - CSV row string
   */
  function repeaterToChirpRow(repeater, index) {
    const freq = parseFrequency(repeater.frequency);
    const tone = parseToneSetting(repeater.tone);
    const dcs = tone.kind === 'dcs';

    // Generate name (callsign + location, max ~20 chars for radio compatibility)
    // Callsign first so truncation keeps callsign visible
    let name = shortLocation(repeater);
    if (repeater.callsign && repeater.callsign !== 'Unknown') {
      name = `${repeater.callsign} ${shortLocation(repeater)}`;
    }
    // Truncate to 20 chars if needed
    name = name.substring(0, 20);

    // Build comment from location + tags
    let comment = formatLocation(repeater);
    if (repeater.tags && repeater.tags.length > 0) {
      const tagStr = repeater.tags.join(', ');
      comment = `${formatLocation(repeater)} - ${tagStr}`;
    }

    // CHIRP CSV columns:
    // Location,Name,Frequency,Duplex,Offset,Tone,rToneFreq,cToneFreq,DtcsCode,DtcsPolarity,RxDtcsCode,CrossMode,Mode,TStep,Skip,Power,Comment,URCALL,RPT1CALL,RPT2CALL,DVCODE
    return [
      index,                    // Location (channel number)
      name,                     // Name
      freq.frequency,           // Frequency
      freq.duplex,              // Duplex
      freq.offset,              // Offset
      dcs ? 'DTCS' : 'Tone',    // Tone: encode only (see parseToneSetting)
      dcs ? '88.5' : tone.freq, // rToneFreq (transmit tone)
      dcs ? '88.5' : tone.freq, // cToneFreq (unused in Tone mode)
      dcs ? tone.code : '023',  // DtcsCode
      'NN',                     // DtcsPolarity
      dcs ? tone.code : '023',  // RxDtcsCode
      'Tone->Tone',             // CrossMode
      'FM',                     // Mode
      '5.00',                   // TStep
      '',                       // Skip
      '5.0W',                   // Power
      comment,                  // Comment
      '',                       // URCALL
      '',                       // RPT1CALL
      '',                       // RPT2CALL
      ''                        // DVCODE
    ].map(csvField).join(',');
  }

  /**
   * Downloads CHIRP CSV file for all SKYWARN repeaters
   */
  async function downloadChirpCSV() {
    try {
      // Fetch all repeaters and filter for active linked repeaters only
      const allRepeaters = await fetchRepeaterData();
      const linkedRepeaters = exportableRepeaters(allRepeaters);

      if (linkedRepeaters.length === 0) {
        alert('No linked repeaters found to export.');
        return;
      }

      // Build CSV header
      const header = 'Location,Name,Frequency,Duplex,Offset,Tone,rToneFreq,cToneFreq,DtcsCode,DtcsPolarity,RxDtcsCode,CrossMode,Mode,TStep,Skip,Power,Comment,URCALL,RPT1CALL,RPT2CALL,DVCODE';

      // Build CSV rows
      const rows = linkedRepeaters.map((r, index) => repeaterToChirpRow(r, index));

      // Combine header and rows
      const csvContent = [header, ...rows].join('\n');

      // Create blob and download
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);

      const chirpDate = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      link.setAttribute('href', url);
      link.setAttribute('download', `ga-skywarn-repeaters-chirp-${chirpDate}.csv`);
      link.style.visibility = 'hidden';

      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      console.log(`✅ Exported ${linkedRepeaters.length} linked SKYWARN repeaters to CHIRP CSV`);
    } catch (error) {
      console.error('Error generating CHIRP CSV:', error);
      alert('Error generating CSV file. Please try again.');
    }
  }

  /**
   * Opens CHIRP import instructions modal
   */
  function exportChirpLinked() {
    openChirpInstructionsModal();
  }

  // ========================================================================
  // RT SYSTEMS CSV EXPORT FUNCTIONALITY
  // ========================================================================

  /**
   * Calculates TX and RX frequencies from base frequency and duplex
   * @param {string} freqStr - Frequency string like "444.600+" or "145.210-"
   * @returns {Object} - { rxFreq, txFreq, offsetFreq, offsetDir }
   */
  function calculateTxRxFrequencies(freqStr) {
    if (!freqStr) return { rxFreq: '', txFreq: '', offsetFreq: '', offsetDir: 'Simplex' };

    const lastChar = freqStr.slice(-1);
    const duplex = (lastChar === '+' || lastChar === '-') ? lastChar : '';
    const baseFreq = parseFloat(duplex ? freqStr.slice(0, -1) : freqStr);

    // Determine offset based on band
    let offsetMHz = 0;
    if (duplex) {
      if (baseFreq >= 144 && baseFreq < 148) {
        offsetMHz = 0.6; // 2 meter
      } else if (baseFreq >= 222 && baseFreq < 225) {
        offsetMHz = 1.6; // 1.25 meter
      } else if (baseFreq >= 420 && baseFreq < 450) {
        offsetMHz = 5.0; // 70 cm
      } else if (baseFreq >= 50 && baseFreq < 54) {
        offsetMHz = 0.5; // 6 meter
      }
    }

    let rxFreq, txFreq;
    if (duplex === '+') {
      rxFreq = baseFreq;
      txFreq = baseFreq + offsetMHz;
    } else if (duplex === '-') {
      rxFreq = baseFreq;
      txFreq = baseFreq - offsetMHz;
    } else {
      // Simplex
      rxFreq = baseFreq;
      txFreq = baseFreq;
    }

    const offsetDir = duplex === '+' ? 'DUP+' : duplex === '-' ? 'DUP-' : 'Simplex';
    const offsetFreq = offsetMHz > 0 ? `${offsetMHz.toFixed(2)} MHz` : '';

    return {
      rxFreq: rxFreq.toFixed(5),
      txFreq: txFreq.toFixed(5),
      offsetFreq: offsetFreq,
      offsetDir: offsetDir
    };
  }

  /**
   * Determines operating mode based on frequency
   * @param {number} frequency - Frequency in MHz
   * @returns {string} - Operating mode (FM or FM Narrow)
   */
  function getOperatingMode(frequency) {
    // UHF repeaters typically use FM Narrow for better selectivity
    // VHF repeaters use standard FM
    if (frequency >= 420 && frequency < 450) {
      return 'FM'; // Most ham UHF repeaters use 25 kHz (FM)
    }
    return 'FM';
  }

  /**
   * Determines step size based on band
   * @param {number} frequency - Frequency in MHz
   * @returns {string} - Step size
   */
  function getStepSize(frequency) {
    if (frequency >= 420 && frequency < 450) {
      return '25 kHz'; // UHF
    }
    return '5 kHz'; // VHF
  }

  /**
   * Converts repeater object to RT Systems CSV row
   * @param {Object} repeater - Repeater object from JSON
   * @param {number} channelNum - Channel number
   * @param {number} bankChNum - Channel number within bank
   * @returns {string} - CSV row string
   */
  function repeaterToRTSystemsRow(repeater, channelNum, bankChNum) {
    const freqs = calculateTxRxFrequencies(repeater.frequency);
    const tone = parseToneSetting(repeater.tone);
    const dcs = tone.kind === 'dcs';
    const baseFreq = parseFloat(freqs.rxFreq);

    // Generate name (callsign + location, max 16 chars for most radios)
    // Callsign first so truncation keeps callsign visible
    let name = shortLocation(repeater);
    if (repeater.callsign && repeater.callsign !== 'Unknown') {
      name = `${repeater.callsign} ${shortLocation(repeater)}`;
    }
    name = name.substring(0, 16);

    // All repeaters go into Bank 22: Skywarn
    const bank = '22: Skywarn';

    // Build comment from location + tags
    let comment = formatLocation(repeater);
    if (repeater.tags && repeater.tags.length > 0) {
      const tagStr = repeater.tags.join(', ');
      comment = `${formatLocation(repeater)} - ${tagStr}`;
    }

    // RT Systems CSV columns:
    // Channel Number,Bank,Bank CH #,Receive Frequency,Transmit Frequency,Offset Frequency,Offset Direction,
    // Operating Mode,Name,Tone Mode,CTCSS,Rx CTCSS,DCS,DCS Polarity,Skip,Step,Digital Squelch,Digital Code,
    // Your Callsign,Rpt-1 CallSign,Rpt-2 CallSign,Comment
    return [
      channelNum,                         // Channel Number
      bank,                               // Bank
      bankChNum.toString().padStart(2, '0'), // Bank CH # (zero-padded)
      freqs.rxFreq,                       // Receive Frequency
      freqs.txFreq,                       // Transmit Frequency
      freqs.offsetFreq,                   // Offset Frequency
      freqs.offsetDir,                    // Offset Direction
      getOperatingMode(baseFreq),         // Operating Mode
      name,                               // Name
      dcs ? 'DCS' : 'Tone',               // Tone Mode: encode only (see parseToneSetting)
      dcs ? '88.5 Hz' : `${tone.freq} Hz`, // CTCSS (transmit tone)
      dcs ? '88.5 Hz' : `${tone.freq} Hz`, // Rx CTCSS (unused in Tone mode)
      dcs ? tone.code : '023',            // DCS
      'Both N',                           // DCS Polarity
      'Off',                              // Skip
      getStepSize(baseFreq),              // Step
      'Off',                              // Digital Squelch
      '0',                                // Digital Code
      '',                                 // Your Callsign
      '',                                 // Rpt-1 CallSign
      '',                                 // Rpt-2 CallSign
      comment                             // Comment
    ].map(csvField).join(',');
  }

  /**
   * Downloads RT Systems CSV file for all SKYWARN repeaters
   */
  async function downloadRTSystemsCSV() {
    try {
      // Fetch all repeaters and filter for active linked repeaters only
      const allRepeaters = await fetchRepeaterData();
      const linkedRepeaters = exportableRepeaters(allRepeaters);

      if (linkedRepeaters.length === 0) {
        alert('No linked repeaters found to export.');
        return;
      }

      // Build CSV header
      const header = 'Channel Number,Bank,Bank CH #,Receive Frequency,Transmit Frequency,Offset Frequency,Offset Direction,Operating Mode,Name,Tone Mode,CTCSS,Rx CTCSS,DCS,DCS Polarity,Skip,Step,Digital Squelch,Digital Code,Your Callsign,Rpt-1 CallSign,Rpt-2 CallSign,Comment';

      // Build CSV rows - all linked repeaters in Bank 22: Skywarn
      const rows = linkedRepeaters.map((r, index) => {
        return repeaterToRTSystemsRow(r, index, index);
      });

      // Combine header and rows
      const csvContent = [header, ...rows].join('\n');

      // Create blob and download
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);

      const rtDate = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      link.setAttribute('href', url);
      link.setAttribute('download', `ga-skywarn-repeaters-rtsystems-${rtDate}.csv`);
      link.style.visibility = 'hidden';

      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      console.log(`✅ Exported ${linkedRepeaters.length} linked SKYWARN repeaters to RT Systems CSV`);
    } catch (error) {
      console.error('Error generating RT Systems CSV:', error);
      alert('Error generating CSV file. Please try again.');
    }
  }

  /**
   * Opens RT Systems import instructions modal
   */
  function exportRTSystemsLinked() {
    openRTSystemsInstructionsModal();
  }

  // ========================================================================
  // IMPORT INSTRUCTIONS MODALS
  // ========================================================================

  // Modal managers (initialized on repeaters.html page)
  let chirpInstructionsModal = null;
  let rtSystemsInstructionsModal = null;

  function openChirpInstructionsModal() {
    if (chirpInstructionsModal) chirpInstructionsModal.open();
  }

  function openRTSystemsInstructionsModal() {
    if (rtSystemsInstructionsModal) rtSystemsInstructionsModal.open();
  }

  // Initialize repeater tables for repeaters.html
  if (currentPage === 'repeaters.html') {
    // Initialize modal managers after DOM is ready
    if (window.UTILS) {
      chirpInstructionsModal = window.UTILS.createModalManager('chirpInstructionsModal', 'chirpModalClose');
      rtSystemsInstructionsModal = window.UTILS.createModalManager('rtSystemsInstructionsModal', 'rtSystemsModalClose');
    }

    // Update repeater validation date (header + export section)
    updateRepeaterValidationDate();

    // Mirror the same human-readable date into the export section
    const exportDateEl = document.getElementById('export-date-display');
    if (exportDateEl) {
      fetch('data/repeaters.json', { method: 'HEAD', cache: 'no-cache' }).then(resp => {
        const lm = resp.headers.get('Last-Modified');
        const d = lm ? new Date(lm) : new Date();
        const formatter = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
        let formattedDate = formatter.format(d);
        const day = d.getDate();
        const suffix = ['th', 'st', 'nd', 'rd'][
          (day % 100 > 10 && day % 100 < 14) ? 0 : (day % 10 < 4) ? day % 10 : 0
        ];
        exportDateEl.textContent = formattedDate.replace(/\d+/, `${day}${suffix}`);
      }).catch(() => { exportDateEl.textContent = 'recently'; });
    }

    renderAllRepeaters().then(() => {
      // Re-initialize search after table is loaded
      const searchInput = document.getElementById('repeater-search-input');
      if (searchInput) {
        searchInput.dispatchEvent(new Event('input'));
      }
    });

    // Attach CSV export button handlers (open modals)
    const exportChirpBtn = document.getElementById('export-chirp-linked');
    if (exportChirpBtn) {
      exportChirpBtn.addEventListener('click', exportChirpLinked);
    }

    const exportRTSystemsBtn = document.getElementById('export-rtsystems-linked');
    if (exportRTSystemsBtn) {
      exportRTSystemsBtn.addEventListener('click', exportRTSystemsLinked);
    }

    // Attach download button handlers inside modals (trigger actual downloads)
    const downloadChirpBtn = document.getElementById('download-chirp-csv');
    if (downloadChirpBtn) {
      downloadChirpBtn.addEventListener('click', downloadChirpCSV);
    }

    const downloadRTSystemsBtn = document.getElementById('download-rtsystems-csv');
    if (downloadRTSystemsBtn) {
      downloadRTSystemsBtn.addEventListener('click', downloadRTSystemsCSV);
    }
  }

  // ========================================================================
  // REPEATER VALIDATION PAGE (repeater-audit.html) — Database quality dashboard
  // ========================================================================
  if (currentPage === 'repeater-audit.html') {
    // ── Helper: render a single validation-source check/x cell ────────────
    // Shared by renderAdminPage()'s Sources table rows and the audit modal
    // below (moved out of renderAdminPage so both can reach it via closure).
    function sourceCell(isConfirmed) {
      return isConfirmed
        ? '<span style="color:var(--accent-green);font-weight:700;">✓</span>'
        : '<span style="color:var(--accent-red);font-weight:700;">✗</span>';
    }


    /**
     * Renders the Network Map card: an SVG generated live from computeNetworkStatus(),
     * plus a legend and a "needs a link" panel for any tagged/linked repeater the
     * graph can't reach from the hub (should be empty — if it isn't, that's a real
     * missing repeaterLinks edge, not a repeater to reclassify; see the "linked stays
     * linked" rule in the project notes).
     * @param {Array<Object>} allRepeaters
     */
    function renderNetworkMap(allRepeaters) {
      const container = document.getElementById('network-map-container');
      const legendEl = document.getElementById('network-map-legend');
      const flaggedEl = document.getElementById('network-map-flagged');
      if (!container) return;

      const status = computeNetworkStatus(allRepeaters);
      const byId = new Map(allRepeaters.map(r => [r.id, r]));

      const hubSeedIds = allRepeaters
        .filter(r => r.callsign === 'W4PSZ' && r.frequency === '444.600+')
        .map(r => r.id);

      const flagged = [...status.entries()].filter(([, st]) => st.tier === 'Standalone');

      // ── Legend ────────────────────────────────────────────────────────────
      if (legendEl) {
        legendEl.innerHTML = `
          <div class="netmap-legend-group">
            <span class="netmap-legend-label">Tier (hop-distance from the hub):</span>
            <span class="netmap-legend-item"><span class="netmap-swatch" style="background:var(--netmap-hub);"></span>Hub</span>
            <span class="netmap-legend-item"><span class="netmap-swatch" style="background:var(--netmap-primary);"></span>Primary (1 hop)</span>
            <span class="netmap-legend-item"><span class="netmap-swatch" style="background:var(--netmap-secondary);"></span>Secondary (2+ hops)</span>
          </div>
          <div class="netmap-legend-group">
            <span class="netmap-legend-label">Role:</span>
            <span class="netmap-legend-item"><span class="netmap-swatch netmap-swatch--relay"></span>Relay (others link through it)</span>
            <span class="netmap-legend-item"><span class="netmap-swatch netmap-swatch--spoke"></span>Spoke (leaf)</span>
          </div>
          <div class="netmap-legend-group">
            <span class="netmap-legend-label">Link:</span>
            <span class="netmap-legend-item"><svg width="24" height="10" aria-hidden="true"><line x1="0" y1="5" x2="24" y2="5" stroke="var(--text-secondary)" stroke-width="2"></line></svg>Full-time</span>
            <span class="netmap-legend-item"><svg width="24" height="10" aria-hidden="true"><line x1="0" y1="5" x2="24" y2="5" stroke="var(--text-secondary)" stroke-width="2" stroke-dasharray="5,4"></line></svg>On-demand</span>
            <span class="netmap-legend-item"><svg width="24" height="10" aria-hidden="true"><line x1="0" y1="5" x2="24" y2="5" stroke="var(--text-secondary)" stroke-width="2" stroke-dasharray="1,3"></line></svg>Same-site companion</span>
          </div>`;
      }

      if (flagged.length === 0) {
        if (flaggedEl) flaggedEl.innerHTML = '';
      } else if (flaggedEl) {
        flaggedEl.innerHTML = `
          <aside class="callout warning" style="margin-top:1rem;">
            <p><strong>${flagged.length} repeater${flagged.length === 1 ? '' : 's'} tagged/linked but no path reaches the hub in the current <code>repeaterLinks</code> data</strong> — per the review rule, this means an edge is missing from the data, not that the repeater should be reclassified:</p>
            <ul style="margin:0.5rem 0 0 1.25rem;">
              ${flagged.map(([id]) => {
                const r = byId.get(id);
                return `<li><a href="#" class="netmap-flagged-link" data-repeater-id="${sanitizeHTML(id)}">${sanitizeHTML(formatLocation(r))} (${sanitizeHTML(r.callsign)} ${sanitizeHTML(r.frequency)})</a></li>`;
              }).join('')}
            </ul>
          </aside>`;
      }

      // Nothing to draw
      if (hubSeedIds.length === 0) {
        container.innerHTML = '<p class="center" style="color:var(--text-secondary);">No hub repeater (W4PSZ-444.600) found in the data.</p>';
        return;
      }

      // ── Layout ────────────────────────────────────────────────────────────
      const CX = 1050, CY = 1050;
      const HUB_ANCHOR_R = 45;
      const HUB_COMPANION_R = 150;
      const PRIMARY_R = 280;
      const RING_GAP = 190;
      const COMPANION_PUSH = 90;

      function nodeWeight(id, memo) {
        if (memo.has(id)) return memo.get(id);
        const st = status.get(id);
        const kids = (st && st.childIds) || [];
        const w = kids.length === 0 ? 1 : kids.reduce((sum, c) => sum + nodeWeight(c, memo), 0);
        memo.set(id, w);
        return w;
      }
      const weightMemo = new Map();

      const angle = new Map();
      function assignAngles(ids, startAngle, endAngle) {
        const weights = ids.map(id => Math.pow(nodeWeight(id, weightMemo), 0.75));
        const total = weights.reduce((a, b) => a + b, 0) || 1;
        let a = startAngle;
        ids.forEach((id, i) => {
          const span = (endAngle - startAngle) * (weights[i] / total);
          angle.set(id, a + span / 2);
          const st = status.get(id);
          if (st && st.childIds.length > 0) assignAngles(st.childIds, a, a + span);
          a += span;
        });
      }
      let topLevel = [];
      hubSeedIds.forEach(hid => {
        const st = status.get(hid);
        if (st) topLevel = topLevel.concat(st.childIds);
      });
      topLevel = [...new Set(topLevel)];
      assignAngles(topLevel, 0, 2 * Math.PI);

      function nodeRadius(id, st) {
        if (hubSeedIds.includes(id)) return HUB_ANCHOR_R;
        if (st.depth === 0) return HUB_COMPANION_R;
        const ring = PRIMARY_R + (st.depth - 1) * RING_GAP;
        return ring + (st.viaCompanion ? COMPANION_PUSH : 0);
      }

      const pos = new Map();
      hubSeedIds.forEach((id) => {
        // A single hub root sits at dead-center; a 2nd+ seed (not expected
        // today) falls back into the angular layout like any other node.
        pos.set(id, { x: CX, y: CY });
      });
      function place(id) {
        const st = status.get(id);
        if (!st || pos.has(id)) return;
        const r = nodeRadius(id, st);
        const a = angle.get(id) || 0;
        pos.set(id, { x: CX + r * Math.cos(a), y: CY + r * Math.sin(a) });
        st.childIds.forEach(place);
      }
      topLevel.forEach(place);

      // ── Draw ──────────────────────────────────────────────────────────────
      const tierVar = { Hub: 'var(--netmap-hub)', Primary: 'var(--netmap-primary)', Secondary: 'var(--netmap-secondary)' };
      const dashForLinkType = { 'on-demand': '5,4' };

      let edgesSvg = '';
      let nodesSvg = '';

      function labelFor(id) {
        const r = byId.get(id);
        return `${formatLocation(r)} — ${r.callsign} ${r.frequency}`;
      }

      // Edges: draw from each non-hub-seed node back to its parent
      status.forEach((st, id) => {
        if (hubSeedIds.includes(id) || !st.parentId) return;
        const p = pos.get(st.parentId);
        const c = pos.get(id);
        if (!p || !c) return;
        const dash = st.viaCompanion ? '1,3' : (dashForLinkType[st.parentLinkType] || '');
        const strokeWidth = st.viaCompanion ? 3 : 1.75;
        edgesSvg += `<line x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${c.x.toFixed(1)}" y2="${c.y.toFixed(1)}" stroke="var(--text-secondary)" stroke-opacity="0.55" stroke-width="${strokeWidth}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
      });

      // Nodes (drawn after edges so they sit on top)
      status.forEach((st, id) => {
        const p = pos.get(id);
        if (!p) return;
        const r = byId.get(id);
        const isSeed = hubSeedIds.includes(id);
        const baseR = isSeed ? 10 : (st.role === 'Relay' ? 8 : 5);
        const fill = tierVar[st.tier] || 'var(--netmap-secondary)';
        const halo = (st.role === 'Relay')
          ? `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${(baseR + 4)}" fill="none" stroke="${fill}" stroke-width="1.5" opacity="0.55"></circle>`
          : '';
        // Label anchor flips at the left/right hemisphere so text never runs back over its own node
        const anchor = p.x >= CX ? 'start' : 'end';
        const dx = p.x >= CX ? baseR + 6 : -(baseR + 6);
        const tooltip = `${labelFor(id)}\n${st.tier} · ${st.role}${st.parentId ? `\nLinks to: ${labelFor(st.parentId)}` : ''}`;
        nodesSvg += `
          <g class="netmap-node" tabindex="0" role="button" data-repeater-id="${sanitizeHTML(id)}" aria-label="${sanitizeHTML(labelFor(id))}, ${st.tier}, ${st.role}">
            <title>${sanitizeHTML(tooltip)}</title>
            ${halo}
            <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${baseR}" fill="${fill}" stroke="var(--bg-body)" stroke-width="1.5"></circle>
            <text x="${(p.x + dx).toFixed(1)}" y="${(p.y - 1).toFixed(1)}" text-anchor="${anchor}" class="netmap-label">${sanitizeHTML(shortLocation(r))}</text>
            <text x="${(p.x + dx).toFixed(1)}" y="${(p.y + 12).toFixed(1)}" text-anchor="${anchor}" class="netmap-label netmap-label-freq">${sanitizeHTML(r.frequency)}</text>
          </g>`;
      });

      const svg = `
        <svg viewBox="0 0 2100 2100" role="img" aria-label="Repeater network map: tier and role of every linked repeater, generated from data/repeaters.json's repeaterLinks graph" class="netmap-svg">
          <text x="${CX}" y="${CY - HUB_ANCHOR_R - 18}" text-anchor="middle" class="netmap-hub-label">WX4PTC Hub</text>
          ${edgesSvg}
          ${nodesSvg}
        </svg>`;

      container.innerHTML = svg;
    }

    async function renderAdminPage() {
      const all = await fetchRepeaterData();

      // Store globally so openRepeaterAuditModal() can look up records
      window.repeatersData = all;

      renderNetworkMap(all);

      // ── Categorize ──────────────────────────────────────────────────────
      const inactive   = all.filter(r => r.active === false);
      const active     = all.filter(r => r.active !== false);
      const linked     = all.filter(r => r.linked === true);
      const nonLinked  = all.filter(r => r.linked === false);
      // Validation tiers, driven by the shared getValidationTier() rule (repeaterbook/owner/club):
      //   3 sources confirmed = fully validated
      //   2 sources confirmed = validated
      //   1 source confirmed  = partially validated
      //   0 sources confirmed = not validated (unverified) — this is what needs staff attention
      const fullyValidated     = all.filter(r => getValidationTier(r).count === 3);
      const validated          = all.filter(r => getValidationTier(r).count === 2);
      const partiallyValidated = all.filter(r => getValidationTier(r).count === 1);
      const unverified          = all.filter(r => getValidationTier(r).count === 0);
      const noCalls    = all.filter(r => r.callsign === 'n0call');
      const noClub     = all.filter(r => !r.clubName);

      // ── Summary stats ───────────────────────────────────────────────────
      const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
      set('stat-total',      all.length);
      set('stat-active',     active.length);
      set('stat-inactive',   inactive.length);
      set('stat-linked',     linked.length);
      set('stat-nonlinked',  nonLinked.length);
      set('stat-verified',      fullyValidated.length);
      set('stat-validated',     validated.length);
      set('stat-partial',       partiallyValidated.length);
      set('stat-unverified',    unverified.length);
      set('stat-nocall',     noCalls.length);

      // ── Helper: render tags as styled badge pills ────────────────────────
      // Uses the shared tagToBadgeClass() so the health page always matches
      // the look of the public repeater tables and detail modal.
      function tagsToBadges(tags) {
        if (!tags || tags.length === 0) return '—';
        const badges = tags.map(tag =>
          `<span class="${tagToBadgeClass(tag)}">${sanitizeHTML(tag)}</span>`
        ).join('');
        return `<div class="tags-container">${badges}</div>`;
      }

      // ── Helper: build a standard admin row (4 or 5 cols) ─────────────────
      // showRef=false omits the trailing RepeaterBook reference-link column
      // (used by Missing Club Info, which isn't about RepeaterBook data).
      function adminRow(r, col3Label, showRef = true) {
        const tags = tagsToBadges(r.tags);
        const linkedBadge = r.linked
          ? '<span style="color:var(--accent-green);font-weight:700;">✓ Linked</span>'
          : '<span style="color:var(--accent-orange);">County Only</span>';
        const refCell = showRef
          ? `<td class="center"><a href="${window.UTILS.sanitizeURL(r.refurl)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">RepeaterBook →</a></td>`
          : '';
        return `
          <tr class="repeater-row" data-repeater-id="${sanitizeHTML(r.id)}">
            <td><strong>${sanitizeHTML(formatLocation(r))}</strong><br>
              <span style="color:var(--text-secondary);font-size:0.9rem;">${sanitizeHTML(r.callsign)}</span></td>
            <td class="center"><strong>${sanitizeHTML(r.frequency)}</strong><br>
              <span style="font-size:0.9rem;">${sanitizeHTML(r.tone || 'None')}</span></td>
            <td class="center">${col3Label !== undefined ? col3Label : linkedBadge}</td>
            <td>${tags}</td>
            ${refCell}
          </tr>`;
      }

      // ── Helper: build a validation-source row (Location/Freq + 3 check cells) ──
      function sourceRow(r) {
        const v = r.validation || {};
        return `
          <tr class="repeater-row" data-repeater-id="${sanitizeHTML(r.id)}">
            <td><strong>${sanitizeHTML(formatLocation(r))}</strong><br>
              <span style="color:var(--text-secondary);font-size:0.9rem;">${sanitizeHTML(r.callsign)}</span></td>
            <td class="center"><strong>${sanitizeHTML(r.frequency)}</strong><br>
              <span style="font-size:0.9rem;">${sanitizeHTML(r.tone || 'None')}</span></td>
            <td>${sanitizeHTML(locationCounty(r))}</td>
            <td>${tagsToBadges(r.tags)}</td>
            <td class="center">${sourceCell(v.owner === true)}</td>
            <td class="center">${sourceCell(v.repeaterbook === true)}</td>
            <td class="center">${sourceCell(v.club === true)}</td>
          </tr>`;
      }

      // ── Helper: render one validation-tier group's table body + count ───
      function renderSourceGroup(tbodyId, countId, list) {
        set(countId, list.length);
        const tbody = document.getElementById(tbodyId);
        if (tbody) {
          tbody.innerHTML = list.length === 0
            ? '<tr><td colspan="7" class="center" style="color:var(--text-secondary);">None.</td></tr>'
            : list.map(sourceRow).join('');
        }
      }

      // ── Validation Sources, grouped by tier (reuses the tier arrays above) ──
      set('sources-count', all.length);
      renderSourceGroup('sources-none-tbody',      'sources-none-count',      unverified);
      renderSourceGroup('sources-partial-tbody',   'sources-partial-count',   partiallyValidated);
      renderSourceGroup('sources-validated-tbody', 'sources-validated-count', validated);
      renderSourceGroup('sources-fully-tbody',     'sources-fully-count',     fullyValidated);

      // ── Inactive ────────────────────────────────────────────────────────
      set('inactive-count', inactive.length);
      const inactiveTbody = document.getElementById('inactive-repeaters-tbody');
      if (inactiveTbody) {
        inactiveTbody.innerHTML = inactive.length === 0
          ? '<tr><td colspan="4" class="center" style="color:var(--accent-green);">✓ No inactive repeaters.</td></tr>'
          : inactive.map(r => {
              const tags = tagsToBadges(r.tags);
              return `
                <tr class="repeater-row" data-repeater-id="${sanitizeHTML(r.id)}">
                  <td><strong>${sanitizeHTML(formatLocation(r))}</strong><br>
                    <span style="color:var(--text-secondary);font-size:0.9rem;">${sanitizeHTML(r.callsign)}</span></td>
                  <td class="center"><strong>${sanitizeHTML(r.frequency)}</strong><br>
                    <span style="font-size:0.9rem;">${sanitizeHTML(r.tone || 'None')}</span></td>
                  <td>${tags}</td>
                  <td>${sanitizeHTML(r.statusNote || '—')}</td>
                </tr>`;
            }).join('');
      }

      // ── Missing club ─────────────────────────────────────────────────────
      set('noclub-count', noClub.length);
      const noClubTbody = document.getElementById('noclub-repeaters-tbody');
      if (noClubTbody) {
        noClubTbody.innerHTML = noClub.length === 0
          ? '<tr><td colspan="4" class="center" style="color:var(--accent-green);">✓ All repeaters have club info.</td></tr>'
          : noClub.map(r => adminRow(r, undefined, false)).join('');
      }
    }

    // ── Helper: scan one repeater record for data-quality problems ─────────
    // Single source of truth for what "auditable" means on this page — feeds
    // the Raw JSON / Data-Quality Issues section of the audit modal below.
    // Not exhaustive of every possible schema violation, just the checks
    // that map onto real fields staff have gotten wrong before (see
    // CLAUDE.md changelog: id typo, statusNote left behind, etc.)
    function computeRepeaterIssues(repeater, allRepeaters) {
      const issues = [];
      const v = repeater.validation || {};
      const knownTags = ['wx4ptc system', 'peach state intertie', 'cherry blossom intertie', 'se linked repeater', 'wx4ema'];

      if (repeater.callsign === 'n0call') {
        issues.push('Callsign not yet identified (n0call) — look up on RepeaterBook and update callsign/refurl.');
      }
      if (!repeater.clubName) {
        issues.push('Missing sponsoring club (clubName is null).');
      }
      if (repeater.active === false && !repeater.statusNote) {
        issues.push('Marked inactive but has no statusNote explaining the outage.');
      }
      if (repeater.active !== false && repeater.statusNote) {
        issues.push('Has a statusNote but is not marked inactive — statusNote should be removed once restored.');
      }
      const tierCount = ['repeaterbook', 'owner', 'club'].filter(k => v[k] === true).length;
      if (tierCount === 0) {
        issues.push('Zero validation sources confirmed (Not Validated tier).');
      }
      if (!repeater.refurl) {
        issues.push('Missing refurl (RepeaterBook reference URL).');
      }
      if (!repeater.location || typeof repeater.location !== 'object') {
        issues.push('Missing location object ({ city, county, site? }).');
      } else {
        if (!repeater.location.city) issues.push('Missing location.city.');
        if (!repeater.location.county) issues.push('Missing location.county.');
      }
      (repeater.tags || []).forEach(tag => {
        if (!knownTags.includes(tag.toLowerCase())) {
          issues.push(`Unrecognized tag "${tag}" — not one of the 5 documented network tags.`);
        }
      });
      if (repeater.callsign !== 'n0call' && repeater.id && !repeater.id.startsWith(`${repeater.callsign}-`)) {
        issues.push(`ID "${repeater.id}" does not follow the CALLSIGN-FREQUENCY convention (expected to start with "${repeater.callsign}-").`);
      }
      const duplicateCount = allRepeaters.filter(r => r.id === repeater.id).length;
      if (duplicateCount > 1) {
        issues.push(`Duplicate ID — ${duplicateCount} records share id "${repeater.id}".`);
      }
      if (repeater.picUrl && repeater.frequency !== '444.600+' && repeater.frequency !== '442.500+') {
        issues.push('Has picUrl set but is not one of the two documented photo-gallery repeaters (444.600+ / 442.500+).');
      }

      return issues;
    }

    // ── Opens the admin audit modal for one repeater ──────────────────────
    // Distinct from the public openRepeaterModal() (repeaters.html): shows
    // which Summary-stat buckets this record falls into, a computed
    // data-quality issue list, and the raw JSON record for direct audit
    // against data/repeaters.json.
    function openRepeaterAuditModal(repeaterId) {
      const all = window.repeatersData || [];
      const repeater = all.find(r => r.id === repeaterId);
      if (!repeater) {
        console.error('Repeater not found:', repeaterId);
        return;
      }

      const modal = document.getElementById('repeaterAuditModal');
      const modalBody = document.getElementById('repeaterAuditBody');
      const modalTitle = document.getElementById('repeaterAuditTitle');
      if (!modal || !modalBody || !modalTitle) return;

      modalTitle.textContent = `${formatLocation(repeater)} — ${repeater.frequency}`;

      const tier = getValidationTier(repeater);
      const v = repeater.validation || {};
      const issues = computeRepeaterIssues(repeater, all);

      let html = '';

      // Summary Status — mirrors the Database Summary card's categorization
      html += `
        <div class="detail-section">
          <h3>Summary Status</h3>
          <div class="detail-grid">
            <div class="detail-label">Active:</div>
            <div class="detail-value">${repeater.active === false
              ? '<span style="color:var(--accent-red);font-weight:700;">✗ Inactive</span>'
              : '<span style="color:var(--accent-green);font-weight:700;">✓ Active</span>'}</div>
            <div class="detail-label">Linked:</div>
            <div class="detail-value">${repeater.linked
              ? '<span style="color:var(--accent-green);font-weight:700;">✓ Linked</span>'
              : '<span style="color:var(--accent-orange);">County Only</span>'}</div>
            <div class="detail-label">Validation Tier:</div>
            <div class="detail-value" style="color:${tier.colorVar};font-weight:700;">${tier.symbol} ${tier.label} (${tier.count}/3)</div>
            <div class="detail-label">Owner Confirmed:</div>
            <div class="detail-value">${sourceCell(v.owner === true)}</div>
            <div class="detail-label">RepeaterBook Confirmed:</div>
            <div class="detail-value">${sourceCell(v.repeaterbook === true)}</div>
            <div class="detail-label">Club Confirmed:</div>
            <div class="detail-value">${sourceCell(v.club === true)}</div>
            <div class="detail-label">Unknown Callsign:</div>
            <div class="detail-value">${repeater.callsign === 'n0call'
              ? '<span style="color:var(--accent-yellow);font-weight:700;">Yes</span>'
              : 'No'}</div>
          </div>
        </div>`;

      // Data-Quality Issues — computed, not stored
      html += `
        <div class="detail-section">
          <h3>Data-Quality Issues (${issues.length})</h3>
          ${issues.length === 0
            ? '<p style="color:var(--accent-green);font-weight:700;">✓ No issues detected on this record.</p>'
            : `<ul class="audit-issues">${issues.map(i => `<li class="audit-issue">${sanitizeHTML(i)}</li>`).join('')}</ul>`}
        </div>`;

      // Raw JSON — for direct comparison against data/repeaters.json
      html += `
        <div class="detail-section">
          <h3 style="display:flex;align-items:center;justify-content:space-between;gap:1rem;">
            <span>Raw JSON</span>
            <button id="auditCopyJsonBtn" class="btn btn-blue" type="button" style="font-size:0.8rem;padding:0.4rem 0.8rem;">Copy JSON</button>
          </h3>
          <pre class="audit-json" id="auditJsonBlock">${window.UTILS.sanitizeHTML(JSON.stringify(repeater, null, 2), false)}</pre>
        </div>`;

      modalBody.innerHTML = html;
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
    }

    // ── Wires up the admin audit modal (open/close/copy) and repeater rows ──
    function setupRepeaterAuditModalHandlers() {
      const modal = document.getElementById('repeaterAuditModal');
      if (!modal) return;

      const closeBtn = document.getElementById('repeaterAuditClose');
      if (closeBtn) {
        closeBtn.addEventListener('click', () => {
          modal.classList.remove('open');
          modal.setAttribute('aria-hidden', 'true');
        });
      }

      // Click outside modal to close
      modal.addEventListener('click', (e) => {
        if (e.target === modal) {
          modal.classList.remove('open');
          modal.setAttribute('aria-hidden', 'true');
        }
      });

      // Copy-JSON button (delegated — content is rebuilt on every open)
      modal.addEventListener('click', (e) => {
        const btn = e.target.closest('#auditCopyJsonBtn');
        if (!btn) return;
        e.stopPropagation();
        const jsonBlock = document.getElementById('auditJsonBlock');
        if (jsonBlock && navigator.clipboard) {
          navigator.clipboard.writeText(jsonBlock.textContent).then(() => {
            const original = btn.textContent;
            btn.textContent = 'Copied!';
            setTimeout(() => { btn.textContent = original; }, 1500);
          }).catch(() => {});
        }
      });

      // Escape key to close
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.classList.contains('open')) {
          modal.classList.remove('open');
          modal.setAttribute('aria-hidden', 'true');
        }
      });

      // Repeater rows open the audit modal, not the public detail modal
      document.querySelectorAll('.repeater-row').forEach(row => {
        row.addEventListener('click', () => {
          const repeaterId = row.getAttribute('data-repeater-id');
          openRepeaterAuditModal(repeaterId);
        });
      });

      // Network map nodes open the same audit modal (click or keyboard)
      const mapContainer = document.getElementById('network-map-container');
      if (mapContainer) {
        mapContainer.addEventListener('click', (e) => {
          const node = e.target.closest('.netmap-node');
          if (!node) return;
          openRepeaterAuditModal(node.getAttribute('data-repeater-id'));
        });
        mapContainer.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          const node = e.target.closest('.netmap-node');
          if (!node) return;
          e.preventDefault();
          openRepeaterAuditModal(node.getAttribute('data-repeater-id'));
        });
      }

      // "Needs a link" flagged-repeater links also open the audit modal
      const flaggedContainer = document.getElementById('network-map-flagged');
      if (flaggedContainer) {
        flaggedContainer.addEventListener('click', (e) => {
          const link = e.target.closest('.netmap-flagged-link');
          if (!link) return;
          e.preventDefault();
          openRepeaterAuditModal(link.getAttribute('data-repeater-id'));
        });
      }
    }

    renderAdminPage().then(() => setupRepeaterAuditModalHandlers());
  }

  // ========================================================================
  // PAGE NAVIGATION TOGGLE (Mobile - accessible real button)
  // ========================================================================
  const pageNav = document.querySelector('.page-nav');
  const pageNavToggle = pageNav ? pageNav.querySelector('.page-nav-toggle') : null;

  if (pageNav && pageNavToggle) {
    // Toggle on button click (keyboard and pointer accessible)
    pageNavToggle.addEventListener('click', () => {
      const isOpen = pageNav.classList.toggle('active');
      pageNavToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });

    // Close when a link is clicked
    pageNav.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => {
        pageNav.classList.remove('active');
        pageNavToggle.setAttribute('aria-expanded', 'false');
      });
    });

    // Close when clicking outside the nav
    document.addEventListener('click', (e) => {
      if (!pageNav.contains(e.target) && pageNav.classList.contains('active')) {
        pageNav.classList.remove('active');
        pageNavToggle.setAttribute('aria-expanded', 'false');
      }
    });

    // Close on Escape key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && pageNav.classList.contains('active')) {
        pageNav.classList.remove('active');
        pageNavToggle.setAttribute('aria-expanded', 'false');
        pageNavToggle.focus();
      }
    });
  }

  // ========================================================================
  // PAGE-NAV ACTIVE-SECTION INDICATOR (T2.8, 2026-05-16 — revised)
  // Marks the current section's nav pill with .is-active as the user scrolls.
  //
  // Why not IntersectionObserver: the first revision used a narrow rootMargin
  // band to detect "the section currently being read." On pages with tall
  // sections (e.g. repeaters.html where the Linked Repeaters table is 1000+px),
  // a section can fully OCCUPY the band without its bbox-edge intersection
  // changing, so no observer callback fires — the previous .is-active sticks.
  //
  // The revised approach: on every scroll/resize, find the LAST section whose
  // top edge has crossed below a trigger line near the top of the viewport.
  // Always picks the right section regardless of section height. The
  // `requestAnimationFrame` throttle keeps perf cost negligible.
  // ========================================================================
  if (pageNav) {
    const navLinks = Array.from(pageNav.querySelectorAll('a[href^="#"]'));
    const pairs = []; // [{ section, link }] in document order

    navLinks.forEach(link => {
      const id = link.getAttribute('href').slice(1);
      const section = id ? document.getElementById(id) : null;
      if (section) pairs.push({ section, link });
    });

    // Sort by document order so we can walk top→bottom and pick the last
    // section whose top has crossed the trigger line.
    pairs.sort((a, b) => {
      const pos = a.section.compareDocumentPosition(b.section);
      return pos & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });

    if (pairs.length) {
      // Trigger line: the LARGER of (sticky-stack bottom + 24px buffer) or
      // 33% down the viewport. The 33% lower-bound is the important part —
      // without it, the highlight only flips when a section header has
      // already scrolled past the sticky nav, which feels laggy. With it,
      // the highlight flips as soon as the next section's header reaches
      // the upper-third of the viewport, matching the user's reading focus.
      // (This matches the docs.stripe.com / Tailwind docs convention.)
      const getTriggerY = () => {
        const headerEl = document.querySelector('.header');
        const navEl = document.querySelector('.page-nav');
        const headerH = headerEl ? headerEl.getBoundingClientRect().height : 0;
        const navH = navEl ? navEl.getBoundingClientRect().height : 0;
        const stickyOffset = headerH + navH + 24;
        const upperThird = window.innerHeight * 0.33;
        return Math.max(stickyOffset, upperThird);
      };

      // End-of-page anchor: if the user scrolls to within 4px of the
      // document bottom, force the LAST section active. Otherwise the
      // last section may never trigger if its top doesn't cross the
      // trigger line before the scroll bottom is reached.
      const isAtBottom = () =>
        (window.innerHeight + window.scrollY) >=
        document.documentElement.scrollHeight - 4;

      function updateActive() {
        const triggerY = getTriggerY();
        let activeLink = null;

        if (isAtBottom()) {
          activeLink = pairs[pairs.length - 1].link;
        } else {
          for (const { section, link } of pairs) {
            if (section.getBoundingClientRect().top <= triggerY) {
              activeLink = link; // keep walking; last one wins
            } else {
              break; // sections are sorted; remainder are further down
            }
          }
        }

        for (const { link } of pairs) {
          link.classList.toggle('is-active', link === activeLink);
        }
      }

      // rAF-throttled scroll/resize listeners. Passive scroll = no input blocking.
      let ticking = false;
      const schedule = () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => {
          updateActive();
          ticking = false;
        });
      };
      window.addEventListener('scroll', schedule, { passive: true });
      window.addEventListener('resize', schedule);

      // Initial state (and re-run after a tick in case layout shifts).
      updateActive();
      setTimeout(updateActive, 100);
    }
  }

  // ========================================================================
  // WHAT TO REPORT MODALS (spotters.html)
  // ========================================================================

  const REPORT_DATA = {
    tornado: {
      title: 'Tornadoes, Funnel Clouds & Wall Clouds',
      colorClass: 'modal-header--tornado',
      sections: [
        {
          heading: 'What to Report',
          items: [
            '<strong>Tornado</strong> — A rotating column of air in contact with the ground. Report immediately.',
            '<strong>Funnel cloud</strong> — Rotating condensation funnel not touching the ground.',
            '<strong>Wall cloud</strong> — A persistent, lowering cloud base with visible rotation.'
          ]
        },
        {
          heading: 'Information to Include',
          items: [
            'Your location (county, nearest cross streets)',
            'Direction of movement and approximate speed',
            'Estimated width and appearance (rope, wedge, stovepipe)',
            'Any damage observed (structures, trees, vehicles)',
            'Time of observation'
          ]
        },
        {
          heading: 'Safety Reminder',
          items: [
            'Never chase a tornado. Report from a safe, sturdy shelter.',
            'Do not attempt to photograph if it puts you at risk.',
            'Move to an interior room on the lowest floor if a tornado is approaching.'
          ]
        }
      ]
    },
    hail: {
      title: 'Hail',
      colorClass: 'modal-header--hail',
      sections: [
        {
          heading: 'Reportable Threshold',
          items: [
            'Quarter size (1 inch) or larger is the official NWS reporting threshold for severe hail.',
            'Smaller hail is still worth reporting if it causes damage.'
          ]
        },
        {
          heading: 'Size Reference Chart',
          items: [
            'Pea — 1/4 inch',
            'Marble / Mothball — 1/2 inch',
            'Penny — 3/4 inch',
            'Nickel — 7/8 inch',
            '<strong>Quarter — 1 inch (severe threshold)</strong>',
            'Half Dollar — 1 1/4 inch',
            'Ping Pong Ball — 1 1/2 inch',
            'Golf Ball — 1 3/4 inch',
            'Tennis Ball — 2 1/2 inch',
            'Baseball — 2 3/4 inch',
            'Softball — 4 inch'
          ]
        },
        {
          heading: 'Information to Include',
          items: [
            'Size of the <em>largest</em> stone observed (use reference above)',
            'Measured diameter if possible (ruler is best)',
            'Any damage — vehicles, crops, windows, roofing',
            'Your location and time of observation'
          ]
        }
      ]
    },
    wind: {
      title: 'Damaging Winds',
      colorClass: 'modal-header--wind',
      sections: [
        {
          heading: 'Reportable Threshold',
          items: [
            'Measured gusts of <strong>58 mph or greater</strong> qualify as severe.',
            'Any wind causing structural damage should be reported regardless of measured speed.'
          ]
        },
        {
          heading: 'What Qualifies',
          items: [
            'Measured gust ≥58 mph from an anemometer or weather station',
            'Large branches (3 inches diameter or greater) broken or downed',
            'Entire trees uprooted or snapped',
            'Roof damage — shingles, panels, or structural damage',
            'Downed power lines (do NOT approach — call 911 and report to NWS)',
            'Vehicles pushed off road or overturned',
            'Any structural damage to buildings'
          ]
        },
        {
          heading: 'Information to Include',
          items: [
            'Measured wind speed and instrument used, if available',
            'Type and extent of damage',
            'Whether damage is isolated or widespread',
            'Your location and time of observation'
          ]
        }
      ]
    },
    flood: {
      title: 'Flooding',
      colorClass: 'modal-header--flood',
      sections: [
        {
          heading: 'What to Report',
          items: [
            'Water over any roadway — even a few inches is dangerous and reportable.',
            'Rising river or stream levels approaching or exceeding banks.',
            'Water entering structures or threatening property.',
            'Vehicles or people stranded by floodwater.'
          ]
        },
        {
          heading: 'Information to Include',
          items: [
            'Exact location — road name/number, mile marker, or cross streets',
            'Estimated water depth on roadway (ankle, knee, waist, etc.)',
            'Whether water is <strong>rising, steady, or falling</strong>',
            'Whether flow is standing or moving (and approximate speed)',
            'Any vehicles stranded or structures threatened',
            'Time flooding began or was first observed'
          ]
        },
        {
          heading: 'Safety Reminder',
          items: [
            '<strong>Turn Around, Don\'t Drown.</strong> Never drive through flooded roads.',
            'Just 6 inches of fast-moving water can knock a person down.',
            '12 inches of water can carry away a small vehicle.',
            'Report from a safe location — do not enter floodwater.'
          ]
        }
      ]
    },
    winter: {
      title: 'Winter Weather',
      colorClass: 'modal-header--winter',
      sections: [
        {
          heading: 'What to Report',
          items: [
            'Snow accumulation (any measurable amount)',
            'Ice accumulation on roads, trees, or power lines',
            'Sleet or freezing rain affecting travel',
            'Visibility reductions due to blowing snow'
          ]
        },
        {
          heading: 'Measurement Guidelines',
          items: [
            '<strong>Snow depth:</strong> Measure from an unobstructed, flat surface away from drifts. Take multiple measurements and average them.',
            '<strong>Ice glaze:</strong> Estimate thickness on a horizontal surface (e.g., car hood, deck railing).',
            '<strong>Sleet:</strong> Report accumulation depth the same as snow.',
            'Report new accumulation since your last observation, not total seasonal depth.'
          ]
        },
        {
          heading: 'Information to Include',
          items: [
            'Type of precipitation (snow, sleet, freezing rain, mixed)',
            'Accumulation depth in inches (snow/sleet) or ice thickness',
            'Road conditions — bare, wet, slushy, snow-covered, icy',
            'Visibility if significantly reduced',
            'Your location and time of observation'
          ]
        }
      ]
    },
    lightning: {
      title: 'Lightning',
      colorClass: 'modal-header--lightning',
      sections: [
        {
          heading: 'What to Report',
          items: [
            'Lightning-caused injury or death',
            'Structure fire caused by lightning strike',
            'Significant property damage from a lightning strike',
            'Power outage or utility equipment damage caused by lightning'
          ]
        },
        {
          heading: 'Information to Include',
          items: [
            'Nature of damage or injury',
            'Number of injuries or fatalities (if any)',
            'Address or location of structure/equipment affected',
            'Whether emergency services have been notified (911)',
            'Time of the strike'
          ]
        },
        {
          heading: 'Safety Reminder',
          items: [
            'If someone is struck, call 911 immediately — lightning strike victims are safe to touch.',
            'Do not shelter under trees, near metal fences, or in open water.',
            'The 30-30 rule: if thunder follows lightning in under 30 seconds, seek shelter.'
          ]
        }
      ]
    }
  };

  function buildReportModalContent(data) {
    return data.sections.map(section => {
      const items = section.items.map(item => `<li style="margin-bottom:0.4rem;">${item}</li>`).join('');
      return `<h4 style="margin:1rem 0 0.5rem; color:var(--text-primary);">${section.heading}</h4><ul style="margin:0 0 0 1.25rem; padding:0;">${items}</ul>`;
    }).join('');
  }

  const reportModal = document.getElementById('reportModal');
  const reportModalClose = document.getElementById('reportModalClose');
  const reportModalTitle = document.getElementById('reportModalTitle');
  const reportModalHeader = document.getElementById('reportModalHeader');
  const reportModalBody = document.getElementById('reportModalBody');

  if (reportModal) {
    // Open modal when clicking a report card
    document.querySelectorAll('.report-card-clickable').forEach(card => {
      const openModal = () => {
        const key = card.dataset.report;
        const data = REPORT_DATA[key];
        if (!data) return;
        reportModalTitle.textContent = data.title;
        reportModalHeader.className = `modal-header ${data.colorClass}`;
        reportModalBody.innerHTML = buildReportModalContent(data);
        reportModal.classList.add('active');
        reportModal.setAttribute('aria-hidden', 'false');
        reportModalClose.focus();
      };
      card.addEventListener('click', openModal);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openModal(); }
      });
    });

    // Close modal
    const closeReportModal = () => {
      reportModal.classList.remove('active');
      reportModal.setAttribute('aria-hidden', 'true');
    };
    reportModalClose.addEventListener('click', closeReportModal);
    reportModal.addEventListener('click', (e) => { if (e.target === reportModal) closeReportModal(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && reportModal.classList.contains('active')) closeReportModal();
    });
  }

})();
