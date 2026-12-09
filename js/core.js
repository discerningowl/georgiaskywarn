/**
 * ──────────────────────────────────────────────────────────────
 * File:   core.js
 * Author: Georgia SKYWARN Development Team
 * Purpose: Core configuration and utilities for Georgia SKYWARN website
 *          Merged from config.js + utils.js for better code organization
 * Change-log:
 *   • 2026-01-09 – Created by merging config.js + utils.js
 *                  - Consolidated duplicate functions (openAlertModal, sanitizeHTML, etc.)
 *                  - Reduced total file count from 9 to 7 (-22%)
 *                  - Added enhanced sanitizeHTML with newline conversion
 *                  - Added modal utilities (closeModal, getAlertColorClass, applyModalColor)
 *                  - Added timestamp utilities (updateTimestampElement)
 * ──────────────────────────────────────────────────────────────
 */

(function () {
  'use strict';

  // ========================================================================
  // CONFIGURATION CONSTANTS (from config.js)
  // ========================================================================

  // Cache TTL values (in milliseconds)
  const CACHE_TTL = {
    // These are also the auto-refresh intervals on the dashboard (nws-api.js),
    // matched to how often NWS refreshes its own copies: alerts/active sends
    // max-age=5, the HWO list max-age=120 (checked 2026-10-26).
    ALERTS: 60 * 1000,            // 1 minute
    HWO: 2 * 60 * 1000,           // 2 minutes (spotter activation comes from the HWO)
    REPEATERS: 24 * 60 * 60 * 1000 // 24 hours (future use)
  };

  // Cache keys for localStorage
  const CACHE_KEYS = {
    ALERTS: 'ffc-all-watches-warnings',
    HWO: 'ffc-hwo-outlook'
  };

  // NWS API configuration
  const NWS_API = {
    BASE_URL: 'https://api.weather.gov',
    USER_AGENT: 'GeorgiaSKYWARN-Site (kq4jp@pm.me)',
    OFFICE: 'FFC',
    OFFICE_NAME: 'NWS Peachtree City',
    TIMEOUT: 10000, // 10 seconds
    // Our own shared copies of the NWS data (functions/api/, 2026-12-09).
    // The page reads these, not api.weather.gov; see nws-api.js "SNAPSHOTS".
    SNAPSHOT_URLS: { ALERTS: '/api/alerts', HWO: '/api/hwo' },
    SNAPSHOT_TIMEOUT: 12000,                // above the function's own worst case (3s wait, 6s NWS timeout)
    JITTER: 0.15,                           // each refresh lands within ±15% of its interval
    BACKOFF_MAX: { ALERTS: 4 * 60 * 1000, HWO: 8 * 60 * 1000 }, // longest wait after failures
    FALLBACK_AFTER_FAILURES: 2,             // snapshot misses in a row before asking NWS directly
    FALLBACK_MAX_DELAY: 30 * 1000,          // random wait before that direct request (data on screen)
    FALLBACK_COLD_MAX_DELAY: 10 * 1000,     // the same with nothing on screen yet
    STALE_FALLBACK_AFTER: 10 * 60 * 1000,   // NWS failing for Cloudflare this long also allows a direct request
    // Oldest data shown at all; past it the card says "unavailable" (the
    // snapshot uses the same limits: functions/api/_snapshot.js maxStale).
    MAX_AGE: { ALERTS: 5 * 60 * 1000, HWO: 60 * 60 * 1000 },
    MAX_BYTES: 5 * 1024 * 1024              // refuse bigger replies
  };

  // UI configuration
  const UI = {
    CHANGELOG_RECENT_COUNT: 6, // Number of most-recent month-cards shown on about.html; rest live on changelog.html
    AUTO_REFRESH_INTERVAL: 5 * 60 * 1000, // DEPRECATED: Now using CACHE_TTL values directly for refresh intervals
    SCROLL_OFFSET_MOBILE: 100,
    SCROLL_OFFSET_DESKTOP: 200,
    BACK_TO_TOP_THRESHOLD: 300 // pixels scrolled before showing back-to-top button
  };

  // Alert classification keywords
  const ALERT_TYPES = {
    WARNING: 'warning',
    WATCH: 'watch',
    ADVISORY: 'advisory'
  };

  // SKYWARN activation detection patterns (three-level urgency system)
  // Based on actual NWS Hazardous Weather Outlook language patterns
  const ACTIVATION_PATTERNS = {
    // Each pattern stays inside one sentence ([^.]*, never .*): a broad .*
    // once ran past the "not" to the next sentence, so "may NOT be needed",
    // "Do not activate spotters" and "not expected. Storms are possible" read
    // as activation (2026-11-06 review). Negations sit right next to the word
    // they negate, as a lookahead after it or a lookbehind before it.
    // scripts/test_activation.js runs every sentence below; run it after any
    // change (node scripts/test_activation.js).

    // RED - Activation requested or definitely needed (highest urgency)
    RED: [
      /SPOTTER\s+ACTIVATION\s+IS\s+(?!NOT\s+)REQUESTED/i,
      /SKYWARN\s+(?:SPOTTER\s+)?ACTIVATION\s+IS\s+(?!NOT\s+)REQUESTED/i,
      /SPOTTER\s+ACTIVATION\s+WILL\s+(?!NOT\s+)(?:LIKELY\s+)?BE\s+NEEDED/i,
      /SKYWARN\s+(?:SPOTTER\s+)?ACTIVATION\s+WILL\s+(?!NOT\s+)(?:LIKELY\s+)?BE\s+NEEDED/i,
      // "activate SKYWARN spotters", but not "do not / don't / no need to activate"
      /(?<!\b(?:NOT|DON'T|NO\s+NEED\s+TO)\s+)\bACTIVATE\s+(?:THE\s+)?(?:SKYWARN|SPOTTER)/i,
      /(?:SKYWARN|SPOTTER)[^.]*\bACTIVATION\s+(?:IS\s+|WILL\s+(?:LIKELY\s+)?BE\s+)?(?:REQUESTED|NEEDED)\b/i
    ],

    // YELLOW - Monitor conditions, activation may be needed (medium urgency)
    YELLOW: [
      /SPOTTER\s+ACTIVATION\s+MAY\s+(?!NOT\s+)BE\s+(?:NEEDED|REQUESTED)/i,
      /SKYWARN\s+(?:SPOTTER\s+)?ACTIVATION\s+MAY\s+(?!NOT\s+)BE\s+(?:NEEDED|REQUESTED)/i,
      // "spotters are encouraged to report", not "spotters are not encouraged"
      /(?:SPOTTER|SKYWARN)[^.]*?(?<!\bNOT\s+)\bENCOURAGED\b/i,
      // "spotter activation is possible", not a stray "possible" later on
      /(?:SPOTTER|SKYWARN)\s+ACTIVATION\s+(?:IS\s+|WILL\s+BE\s+|MAY\s+BE\s+|REMAINS\s+)?POSSIBLE/i,
      /POSSIBLE\s+(?:SKYWARN\s+)?SPOTTER\s+ACTIVATION/i
    ],

    // GREEN - Stand down, activation not needed (low urgency)
    GREEN: [
      /SPOTTER\s+ACTIVATION\s+(?:IS\s+)?NOT\s+(?:EXPECTED|NEEDED|ANTICIPATED|REQUESTED)/i,
      /SKYWARN\s+(?:SPOTTER\s+)?ACTIVATION\s+(?:IS\s+)?NOT\s+(?:EXPECTED|NEEDED|ANTICIPATED|REQUESTED)/i,
      /SPOTTER\s+ACTIVATION\s+WILL\s+NOT\s+BE\s+NEEDED/i,
      /SKYWARN\s+(?:SPOTTER\s+)?ACTIVATION\s+WILL\s+NOT\s+BE\s+NEEDED/i,
      /NO\s+(?:SPOTTER\s+)?ACTION\s+NEEDED/i
    ]
  };

  // ========================================================================
  // UTILITY FUNCTIONS (from utils.js)
  // ========================================================================

  // Use APP_VERSION from version.js (single source of truth)
  const VERSION_KEY = 'georgiaskywarn-utils-version';

  /**
   * Clear all localStorage caches if version has changed
   * This forces mobile browsers to fetch fresh data when JavaScript updates
   */
  function checkAndClearOldCaches() {
    try {
      const APP_VERSION = window.APP_VERSION || 'unknown';
      const storedVersion = localStorage.getItem(VERSION_KEY);

      if (storedVersion !== APP_VERSION) {
        console.log(`[UTILS] Version change detected (${storedVersion} → ${APP_VERSION}), clearing all caches...`);

        // Clear all Georgia SKYWARN caches
        const keysToRemove = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && (key.startsWith('ffc-') || key.startsWith('georgiaskywarn-'))) {
            keysToRemove.push(key);
          }
        }

        keysToRemove.forEach(key => {
          console.log(`[UTILS] Removing stale cache: ${key}`);
          localStorage.removeItem(key);
        });

        // Update stored version
        localStorage.setItem(VERSION_KEY, APP_VERSION);
        console.log(`[UTILS] Cache cleared. New version: ${APP_VERSION}`);
      }
    } catch (err) {
      console.error('[UTILS] Error checking cache version:', err);
    }
  }

  // Run cache version check immediately on load
  checkAndClearOldCaches();

  /**
   * Creates a localStorage cache manager with TTL support
   * @param {string} cacheKey - localStorage key for this cache
   * @param {number} ttl - Time to live in milliseconds
   * @returns {Object} - Cache manager with get/set/clear methods
   */
  function createCache(cacheKey, ttl) {
    return {
      get: () => {
        try {
          const cached = localStorage.getItem(cacheKey);
          if (!cached) return null;

          const { timestamp, data } = JSON.parse(cached);
          const age = Date.now() - timestamp;

          if (age > ttl) {
            localStorage.removeItem(cacheKey);
            return null;
          }

          return data;
        } catch (err) {
          console.error(`Cache get error for ${cacheKey}:`, err);
          return null;
        }
      },

      // When the data was fetched (ms since epoch), or 0 if nothing is saved.
      getTimestamp: () => {
        try {
          const cached = localStorage.getItem(cacheKey);
          return cached ? (JSON.parse(cached).timestamp || 0) : 0;
        } catch (err) {
          return 0;
        }
      },

      set: (data) => {
        try {
          const cacheData = {
            timestamp: Date.now(),
            data: data
          };
          localStorage.setItem(cacheKey, JSON.stringify(cacheData));
        } catch (err) {
          console.error(`Cache set error for ${cacheKey}:`, err);
        }
      },

      clear: () => {
        try {
          localStorage.removeItem(cacheKey);
        } catch (err) {
          console.error(`Cache clear error for ${cacheKey}:`, err);
        }
      }
    };
  }

  /**
   * Creates a modal manager for a given modal element
   * @param {string} modalId - ID of the modal backdrop element
   * @param {string} closeButtonId - ID of the close button
   * @returns {Object|null} - Modal manager with open/close methods, or null if modal not found
   */
  function createModalManager(modalId, closeButtonId) {
    const modal = document.getElementById(modalId);
    const closeBtn = document.getElementById(closeButtonId);

    if (!modal) {
      console.warn(`Modal element #${modalId} not found`);
      return null;
    }

    const open = (contentHTML) => {
      // If content provided and modal has a body element, update it
      const modalBody = modal.querySelector('.modal-body');
      if (contentHTML && modalBody) {
        modalBody.innerHTML = contentHTML;
      }

      modal.classList.add('active');
      document.body.style.overflow = 'hidden';
    };

    const close = () => {
      modal.classList.remove('active');
      document.body.style.overflow = '';
    };

    // Attach event listeners
    if (closeBtn) {
      closeBtn.addEventListener('click', close);
    }

    // Click outside to close
    modal.addEventListener('click', (e) => {
      if (e.target === modal) close();
    });

    // Escape key to close
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal.classList.contains('active')) {
        close();
      }
    });

    return { open, close, element: modal };
  }

  /**
   * Fetches JSON data with error handling
   * @param {string} url - URL to fetch from
   * @param {string} errorContext - Context description for error messages
   * @returns {Promise<any>} - Parsed JSON data
   * @throws {Error} - If fetch fails or response is not ok
   */
  async function fetchJSON(url, errorContext = 'data') {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
      return await response.json();
    } catch (error) {
      console.error(`Error loading ${errorContext}:`, error);
      throw error;
    }
  }

  /**
   * Sanitizes HTML string to prevent XSS attacks
   * @param {string} str - String to sanitize
   * @param {boolean} convertNewlines - If true, converts \n to <br> tags
   * @returns {string} - Sanitized HTML
   */
  function sanitizeHTML(str, convertNewlines = false) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    let result = div.innerHTML;
    if (convertNewlines) {
      result = result.replace(/\n/g, '<br>');
    }
    return result;
  }

  /**
   * Validates and sanitizes URLs to prevent injection attacks
   * Only allows http: and https: protocols
   * @param {string} url - URL to validate
   * @returns {string} - Sanitized URL or '#' if invalid
   */
  function sanitizeURL(url) {
    if (!url) return '#';

    try {
      const parsed = new URL(url);
      // Only allow http and https protocols
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return url;
      }
      console.warn('[SECURITY] Blocked non-HTTP(S) URL:', url);
    } catch (e) {
      console.warn('[SECURITY] Invalid URL detected:', url);
    }

    return '#'; // Fallback for invalid URLs
  }

  /**
   * DOM manipulation helpers
   */
  const DOM = {
    show: (el, display = 'block') => {
      if (el) el.style.display = display;
    },

    hide: (el) => {
      if (el) el.style.display = 'none';
    },

    toggle: (el, className) => {
      if (el) el.classList.toggle(className);
    },

    addClass: (el, className) => {
      if (el) el.classList.add(className);
    },

    removeClass: (el, className) => {
      if (el) el.classList.remove(className);
    },

    hasClass: (el, className) => {
      return el ? el.classList.contains(className) : false;
    }
  };

  /**
   * Debounces a function call
   * @param {Function} func - Function to debounce
   * @param {number} wait - Milliseconds to wait
   * @returns {Function} - Debounced function
   */
  function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
      const later = () => {
        clearTimeout(timeout);
        func(...args);
      };
      clearTimeout(timeout);
      timeout = setTimeout(later, wait);
    };
  }

  /**
   * Formats a date string to locale string
   * @param {string} dateString - ISO date string
   * @returns {string} - Formatted date string
   */
  function formatDate(dateString) {
    try {
      return new Date(dateString).toLocaleString();
    } catch (err) {
      console.error('Error formatting date:', err);
      return dateString;
    }
  }

  /**
   * Gets current page filename from URL
   * @returns {string} - Current page filename (e.g., 'index.html')
   */
  function getCurrentPage() {
    const page = window.location.pathname.split('/').pop() || 'index.html';
    // Cloudflare Pages serves /repeaters without .html extension
    return page.includes('.') ? page : page + '.html';
  }

  /**
   * Closes a modal by removing active class and restoring body scroll
   * @param {string} modalId - ID of the modal element to close
   */
  function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    modal.classList.remove('active');
    document.body.style.overflow = '';
  }

  /**
   * Determines the color class for an alert based on its event type
   * @param {string} eventType - Alert event type (e.g., "Tornado Warning", "Flood Watch")
   * @returns {string} - Color class name ('red', 'yellow', or 'blue')
   */
  function getAlertColorClass(eventType) {
    if (!eventType) return 'blue';
    const eventLower = eventType.toLowerCase();
    if (eventLower.includes('warning')) return 'red';
    if (eventLower.includes('watch')) return 'yellow';
    return 'blue';
  }

  /**
   * Applies a color class to a modal header element
   * @param {HTMLElement} modalHeader - The modal header element
   * @param {string} colorClass - Color class to apply ('red', 'yellow', 'blue', or 'green')
   */
  function applyModalColor(modalHeader, colorClass) {
    if (!modalHeader) return;
    // Remove all existing color classes
    modalHeader.classList.remove('modal-header--red', 'modal-header--yellow', 'modal-header--blue', 'modal-header--green');
    // Add the new color class
    modalHeader.classList.add(`modal-header--${colorClass}`);
  }

  /**
   * Opens the alert modal and populates it with alert data
   * Unified function to prevent duplication between scripts.js and nws-api.js
   * @param {Object} alertData - Alert data object from NWS API
   * @param {string} modalId - ID of the modal element (default: 'alertModal')
   */
  function openAlertModal(alertData, modalId = 'alertModal') {
    const modal = document.getElementById(modalId);
    const modalTitle = document.getElementById('modalTitle');
    const modalBody = document.getElementById('modalBody');
    const modalHeader = modal?.querySelector('.modal-header');

    if (!modal || !modalTitle || !modalBody || !modalHeader) return;

    const p = alertData.properties;

    // Determine alert color and apply to modal header
    const colorClass = getAlertColorClass(p.event);
    applyModalColor(modalHeader, colorClass);

    // Set modal title
    modalTitle.textContent = p.event || 'Weather Alert';

    // Build modal body content
    let bodyHTML = `<p><strong>Area:</strong> ${sanitizeHTML(p.areaDesc || 'N/A')}</p>`;

    if (p.headline) {
      bodyHTML += `<p><strong>Headline:</strong> ${sanitizeHTML(p.headline)}</p>`;
    }

    if (p.description) {
      bodyHTML += `<p><strong>Description:</strong></p><p>${sanitizeHTML(p.description, true)}</p>`;
    }

    if (p.instruction) {
      bodyHTML += `<p><strong>Instructions:</strong></p><p>${sanitizeHTML(p.instruction, true)}</p>`;
    }

    if (p.expires) {
      const expiresDate = new Date(p.expires).toLocaleString();
      bodyHTML += `<p><strong>Expires:</strong> ${expiresDate}</p>`;
    }

    modalBody.innerHTML = bodyHTML;

    // Open the modal
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
  }

  /**
   * Updates a timestamp element with the current time
   * @param {string} elementId - ID of the element to update
   * @param {string} prefix - Optional prefix text (default: 'Updated: ')
   */
  function updateTimestampElement(elementId, prefix = 'Updated: ', when = new Date()) {
    const element = document.getElementById(elementId);
    if (element) {
      const now = when.toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit'
      });
      element.textContent = `${prefix}${now}`;
    }
  }

  // ========================================================================
  // EXPORTS
  // ========================================================================

  // Export configuration to global namespace
  window.CONFIG = {
    CACHE_TTL,
    CACHE_KEYS,
    NWS_API,
    UI,
    ALERT_TYPES,
    ACTIVATION_PATTERNS
  };

  // Export utilities to global namespace
  window.UTILS = {
    createCache,
    createModalManager,
    fetchJSON,
    sanitizeHTML,
    sanitizeURL,
    DOM,
    debounce,
    formatDate,
    getCurrentPage,
    closeModal,
    getAlertColorClass,
    applyModalColor,
    openAlertModal,
    updateTimestampElement
  };

  // Version check logs
  console.log('[CONFIG] Loaded with activation patterns:', Object.keys(ACTIVATION_PATTERNS));
  console.log('[UTILS] Core utilities loaded (merged from config.js + utils.js)');

})();
