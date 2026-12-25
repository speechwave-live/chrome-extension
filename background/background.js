// Phoenix UMD build loaded via importScripts exposes the Phoenix global.
// default_remote_config.js exposes the DEFAULT_REMOTE_CONFIG global.
importScripts('../lib/phoenix.js', '../lib/default_remote_config.js');

const { Socket } = Phoenix;

const DEV_MODE = false; // set to true locally for testing
const HOST = DEV_MODE ? "ws://localhost:4000" : "wss://speechwave.live";

// The channel protocol version this extension speaks, sent in the join
// params. Version 2 uses the canonical refusal reasons and config keys
// (see speechwave's docs/specs/2026-12-06-api-versioning-design.md).
const API_VERSION = 2;

// setTimeout caps its delay at 2^31-1 ms. Infinity/null coerce to 0 (immediate).
const MAX_TIMEOUT_MS = 2147483647;

// --- State ---
let socket = null;
let channel = null;
let currentSlide = 0;
let debugEnabled = false;
let lastKnownSettings = null;
let lastKnownTuning = null;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isConnected() {
  return socket !== null && socket.isConnected();
}

function debug(...args) {
  if (debugEnabled) console.log('[Speechwave SW]', ...args);
}

/**
 * Find all open Google Slides presentation tabs, using the same URL patterns
 * the manifest injects the content script into.
 */
function querySlidesTabs(callback) {
  const { matches } = chrome.runtime.getManifest().content_scripts[0];
  chrome.tabs.query({ url: matches }, callback);
}

/**
 * Send a message to all open Google Slides presentation tabs.
 * Errors per-tab (e.g. no listener) are suppressed.
 */
function broadcastToSlidesTabs(msg) {
  querySlidesTabs((tabs) => {
    for (const tab of tabs) {
      chrome.tabs.sendMessage(tab.id, msg, () => {
        void chrome.runtime.lastError; // suppress "no listener" errors
      });
    }
  });
}

/**
 * Ping the open Slides tabs and call onResult(true) if any of them has no
 * live content script. Chrome only injects content scripts into pages loaded
 * after the extension is installed or updated, so a tab that was already open
 * can't show reactions until it is reloaded.
 *
 * Tabs that are still loading or discarded are skipped: they get the content
 * script when they load. onResult(true) fires on the first failed ping, so a
 * frozen tab that never replies can't hold back the answer for the others.
 */
function checkSlidesTabs(onResult) {
  querySlidesTabs((tabs) => {
    const loadedTabs = tabs.filter((tab) => tab.status === 'complete' && !tab.discarded);
    let pending = loadedTabs.length;
    let reloadNeeded = false;

    if (pending === 0) {
      onResult(false);
      return;
    }

    for (const tab of loadedTabs) {
      chrome.tabs.sendMessage(tab.id, { type: 'PING' }, () => {
        const failed = Boolean(chrome.runtime.lastError);
        pending -= 1;
        if (reloadNeeded) return; // already reported
        if (failed) {
          reloadNeeded = true;
          onResult(true);
        } else if (pending === 0) {
          onResult(false);
        }
      });
    }
  });
}

/**
 * Send a message to the popup. Suppresses errors when the popup is closed.
 */
function notifyPopup(msg) {
  chrome.runtime.sendMessage(msg, () => {
    void chrome.runtime.lastError;
  });
}

/**
 * Read the saved Talk slug and pass it to callback (undefined if there is none).
 *
 * Versions up to 1.0.2 saved it under the key `slug`. A value found only there
 * is moved to `talkSlug`, so an updated install still reconnects.
 */
function readTalkSlug(callback) {
  chrome.storage.local.get(['talkSlug', 'slug'], ({ talkSlug, slug: legacySlug }) => {
    if (!talkSlug && legacySlug) {
      chrome.storage.local.set({ talkSlug: legacySlug });
      chrome.storage.local.remove('slug');
    }
    callback(talkSlug || legacySlug);
  });
}

/**
 * Read the Talk slug + apiKey from storage and call connect() if both are
 * present and no connection is currently active.
 */
function reconnectFromStorage() {
  readTalkSlug((talkSlug) => {
    if (talkSlug) {
      chrome.storage.sync.get('apiKey', ({ apiKey }) => {
        if (apiKey && !isConnected()) connect(talkSlug, apiKey);
      });
    }
  });
}

// ---------------------------------------------------------------------------
// connect()
// ---------------------------------------------------------------------------

function connect(talkSlug, apiKey, onResult) {
  // Tear down any existing connection first
  if (socket) {
    socket.disconnect();
    socket = null;
    channel = null;
    currentSlide = 0;
  }

  // Phoenix Socket's built-in reconnect and channel rejoin are disabled.
  // Chrome MV3 can re-run module-level code without destroying the old JS
  // context, so Phoenix's internal timers create zombie sockets our code
  // can't reach. We handle reconnection ourselves via reconnectFromStorage().
  //
  // The logger and onError callbacks use an identity check (socket === s) to
  // suppress noise from zombie sockets. After a SW restart, the module-level
  // `socket` points to the new Socket; the old Socket's callbacks see the
  // mismatch and stay silent. Without this, heartbeat timeouts on zombie
  // sockets log alarming but harmless "error" and "reconnect" messages.
  const s = new Socket(`${HOST}/socket`, {
    logger: (kind, msg, data) => { if (socket === s) debug(kind, msg, data); },
    reconnectAfterMs: () => MAX_TIMEOUT_MS,
    rejoinAfterMs: () => MAX_TIMEOUT_MS,
  });

  s.onError(() => {
    if (socket === s) {
      console.warn('[Speechwave SW] Socket error — scheduling reconnect');
      socket = null;
      channel = null;
      reconnectFromStorage();
    }
  });

  s.connect();
  debug('connect()', talkSlug);

  const c = s.channel(`reactions:${talkSlug}`, { api_key: apiKey, api_version: API_VERSION });
  socket = s;
  channel = c;

  c.on('new_reaction', ({ emoji }) => {
    debug('new_reaction', emoji);
    broadcastToSlidesTabs({ type: 'RENDER_EMOJI', emoji });
  });

  c.join()
    .receive('ok', (payload) => {
      console.info(`[Speechwave SW] Joined reactions:${talkSlug}`);
      if (payload && payload.settings && payload.tuning) {
        lastKnownSettings = payload.settings;
        lastKnownTuning = payload.tuning;
        chrome.storage.local.set({ lastKnownSettings, lastKnownTuning });
        broadcastToSlidesTabs({
          type: 'SET_REMOTE_CONFIG',
          settings: lastKnownSettings,
          tuning: lastKnownTuning,
        });
      }
      if (onResult) onResult({ connected: true });
    })
    .receive('error', ({ reason }) => {
      console.warn(`[Speechwave SW] Channel join failed: ${reason}`);
      s.disconnect();
      if (socket === s) {
        socket = null;
        channel = null;
        if (onResult) {
          onResult({ connected: false, error: reason });
        } else {
          notifyPopup({ type: 'CONNECT_ERROR', reason });
        }
      }
    });

  c.onClose(() => {
    s.disconnect();
    if (socket === s) {
      socket = null;
      channel = null;
      notifyPopup({ type: 'CONNECT_ERROR', reason: 'closed_by_server' });
    }
  });
}

// ---------------------------------------------------------------------------
// Message listener
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'SET_TALK_SLUG') {
    // Persist the Talk slug so we can reconnect after service worker restart
    chrome.storage.local.set({ talkSlug: msg.talkSlug });
    connect(msg.talkSlug, msg.apiKey, sendResponse);
    return true; // keep message channel open for async join result

  } else if (msg.type === 'DISCONNECT') {
    if (socket) {
      socket.disconnect();
      socket = null;
      channel = null;
      currentSlide = 0;
    }
    chrome.storage.local.remove(['talkSlug', 'slug']);
    sendResponse({ connected: false });

  } else if (msg.type === 'GET_STATUS') {
    sendResponse({ connected: isConnected(), slide: currentSlide });

  } else if (msg.type === 'START_SESSION') {
    if (!channel) {
      sendResponse({ error: 'not_connected' });
      return;
    }
    channel
      .push('start_session', {})
      .receive('ok', ({ session_id, label }) => sendResponse({ session_id, label }))
      .receive('error', ({ reason }) => sendResponse({ error: reason }));
    return true; // keep the message channel open for the async reply

  } else if (msg.type === 'STOP_SESSION') {
    if (!channel) {
      sendResponse({ error: 'not_connected' });
      return;
    }
    channel
      .push('stop_session', { session_id: msg.sessionId })
      .receive('ok', () => sendResponse({ stopped: true }))
      .receive('error', ({ reason }) => sendResponse({ error: reason }));
    return true; // keep the message channel open for the async reply

  } else if (msg.type === 'SLIDE_CHANGED') {
    currentSlide = msg.slide;
    if (isConnected() && channel) {
      channel.push('slide_changed', { slide: currentSlide });
    }
    notifyPopup({ type: 'SLIDE_CHANGED', slide: currentSlide });
    // no sendResponse needed

  } else if (msg.type === 'GET_REMOTE_CONFIG') {
    sendResponse({
      settings: lastKnownSettings || DEFAULT_REMOTE_CONFIG.settings,
      tuning: lastKnownTuning || DEFAULT_REMOTE_CONFIG.tuning,
    });
    // synchronous — no `return true` needed

  } else if (msg.type === 'CHECK_SLIDES_TABS') {
    checkSlidesTabs((reloadNeeded) => sendResponse({ reloadNeeded }));
    return true; // keep the message channel open for the async reply

  } else if (msg.type === 'TEST_FIREWORKS') {
    broadcastToSlidesTabs({ type: 'TEST_FIREWORKS' });
    // no sendResponse needed

  } else if (msg.type === 'SET_DEBUG') {
    debugEnabled = msg.enabled;
    debug('Debug logging', debugEnabled ? 'enabled' : 'disabled');
  }
});

// ---------------------------------------------------------------------------
// Startup: read debug flag, then auto-reconnect
// ---------------------------------------------------------------------------

chrome.storage.local.get(
  { debugEnabled: false, lastKnownSettings: null, lastKnownTuning: null },
  ({ debugEnabled: val, lastKnownSettings: storedSettings, lastKnownTuning: storedTuning }) => {
    debugEnabled = val;
    if (debugEnabled) debug('Service worker started, debug logging active');
    if (storedSettings && storedTuning) {
      lastKnownSettings = storedSettings;
      lastKnownTuning = storedTuning;
    }
  }
);

reconnectFromStorage();
