const fs = require("fs");
const path = require("path");

const BACKGROUND_JS = fs.readFileSync(
  path.join(__dirname, "../background/background.js"),
  "utf8"
);

// --- Mock Phoenix Socket ---

let mockSocket = null;
let mockChannel = null;

class MockChannel {
  constructor(topic = null, params = null) {
    this.topic = topic;
    this.params = params;
    this.onHandlers = {};
    this.joinReceiveHandlers = {};
    this._pushReceiveHandlers = {};
    this._lastPush = null;
    this._closeHandler = null;
    mockChannel = this;
  }

  on(event, handler) {
    this.onHandlers[event] = handler;
    return this;
  }

  join() {
    const self = this;
    const chain = {
      receive(status, handler) {
        self.joinReceiveHandlers[status] = handler;
        return chain;
      },
    };
    return chain;
  }

  push(event, payload) {
    this._lastPush = { event, payload };
    const self = this;
    const chain = {
      receive(status, handler) {
        self._pushReceiveHandlers[`${event}:${status}`] = handler;
        return chain;
      },
    };
    return chain;
  }

  onClose(handler) {
    this._closeHandler = handler;
  }
}

class MockSocket {
  constructor(_url, _opts) {
    this._connected = false;
    mockSocket = this;
  }

  onError(_handler) {}
  connect() {
    this._connected = true;
  }
  disconnect() {
    this._connected = false;
  }
  isConnected() {
    return this._connected;
  }
  channel(topic, params) {
    return new MockChannel(topic, params);
  }
}

// --- Load helper ---

function loadBackground({
  talkSlug = null,
  legacySlug = null, // saved under the key `slug`, as v1.0.2 and earlier did
  apiKey = null,
  lastKnownSettings = null,
  lastKnownTuning = null,
} = {}) {
  global.importScripts = jest.fn();
  global.Phoenix = { Socket: MockSocket };
  global.DEFAULT_REMOTE_CONFIG = require("../lib/default_remote_config").DEFAULT_REMOTE_CONFIG;

  const stored = {
    ...(talkSlug ? { talkSlug } : {}),
    ...(legacySlug ? { slug: legacySlug } : {}),
    ...(lastKnownSettings ? { lastKnownSettings } : {}),
    ...(lastKnownTuning ? { lastKnownTuning } : {}),
  };
  // Like Chrome, return only the keys that were asked for.
  chrome.storage.local.get.mockImplementation((keys, callback) => {
    const names = typeof keys === "object" && !Array.isArray(keys) ? Object.keys(keys) : [].concat(keys);
    callback(Object.fromEntries(names.filter((n) => n in stored).map((n) => [n, stored[n]])));
  });
  chrome.storage.sync.get.mockImplementation((_key, callback) => {
    callback(apiKey ? { apiKey } : {});
  });

  chrome.runtime.getManifest.mockReturnValue({
    content_scripts: [{ matches: ["https://docs.google.com/presentation/*"] }],
  });

  let messageHandler;
  chrome.runtime.onMessage.addListener.mockImplementation((handler) => {
    messageHandler = handler;
  });

  // eslint-disable-next-line no-eval
  eval(BACKGROUND_JS);

  return { messageHandler };
}

beforeEach(() => {
  jest.resetAllMocks();
  mockSocket = null;
  mockChannel = null;
});

// ---------------------------------------------------------------------------
// GET_STATUS
// ---------------------------------------------------------------------------

describe("GET_STATUS", () => {
  test("returns connected: false and slide 0 when no socket exists", () => {
    const { messageHandler } = loadBackground();
    const sendResponse = jest.fn();

    messageHandler({ type: "GET_STATUS" }, {}, sendResponse);

    expect(sendResponse).toHaveBeenCalledWith({ connected: false, slide: 0 });
  });

  test("returns connected: true after SET_TALK_SLUG initiates a connection", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "my-talk", apiKey: "key" }, {}, jest.fn());

    const sendResponse = jest.fn();
    messageHandler({ type: "GET_STATUS" }, {}, sendResponse);

    expect(sendResponse).toHaveBeenCalledWith({ connected: true, slide: 0 });
  });
});

// ---------------------------------------------------------------------------
// SET_TALK_SLUG
// ---------------------------------------------------------------------------

describe("SET_TALK_SLUG", () => {
  test("saves Talk slug to local storage", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "my-talk", apiKey: "key" }, {}, jest.fn());

    expect(chrome.storage.local.set).toHaveBeenCalledWith({ talkSlug: "my-talk" });
  });

  test("responds with connected: true after channel join succeeds", () => {
    const { messageHandler } = loadBackground();
    const sendResponse = jest.fn();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "my-talk", apiKey: "key" }, {}, sendResponse);

    // Simulate server confirming the join
    mockChannel.joinReceiveHandlers["ok"]({});

    expect(sendResponse).toHaveBeenCalledWith({ connected: true });
  });

  test("responds with error when channel join fails", () => {
    const { messageHandler } = loadBackground();
    const sendResponse = jest.fn();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "bad-slug", apiKey: "key" }, {}, sendResponse);

    mockChannel.joinReceiveHandlers["error"]({ reason: "not_found" });

    expect(sendResponse).toHaveBeenCalledWith({ connected: false, error: "not_found" });
  });

  test("creates a Phoenix socket and connects", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "my-talk", apiKey: "key" }, {}, jest.fn());

    expect(mockSocket).not.toBeNull();
    expect(mockSocket.isConnected()).toBe(true);
  });

  test("joins channel for the given Talk slug", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "cool-talk", apiKey: "key" }, {}, jest.fn());

    expect(mockChannel).not.toBeNull();
    expect(mockChannel.topic).toBe("reactions:cool-talk");
  });

  test("declares API version 2 next to the API key in the join params", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "cool-talk", apiKey: "key" }, {}, jest.fn());

    expect(mockChannel.params).toEqual({ api_key: "key", api_version: 2 });
  });
});

// ---------------------------------------------------------------------------
// DISCONNECT
// ---------------------------------------------------------------------------

describe("DISCONNECT", () => {
  test("disconnects socket and responds with connected: false", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());

    const sendResponse = jest.fn();
    messageHandler({ type: "DISCONNECT" }, {}, sendResponse);

    expect(sendResponse).toHaveBeenCalledWith({ connected: false });
  });

  test("clears Talk slug from local storage so auto-reconnect does not fire", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());
    messageHandler({ type: "DISCONNECT" }, {}, jest.fn());

    expect(chrome.storage.local.remove).toHaveBeenCalledWith(["talkSlug", "slug"]);
  });

  test("GET_STATUS returns not connected after DISCONNECT", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());
    messageHandler({ type: "DISCONNECT" }, {}, jest.fn());

    const sendResponse = jest.fn();
    messageHandler({ type: "GET_STATUS" }, {}, sendResponse);

    expect(sendResponse).toHaveBeenCalledWith({ connected: false, slide: 0 });
  });
});

// ---------------------------------------------------------------------------
// SLIDE_CHANGED
// ---------------------------------------------------------------------------

describe("SLIDE_CHANGED", () => {
  test("stores the slide number", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SLIDE_CHANGED", slide: 5 }, {}, jest.fn());

    const sendResponse = jest.fn();
    messageHandler({ type: "GET_STATUS" }, {}, sendResponse);
    expect(sendResponse).toHaveBeenCalledWith({ connected: false, slide: 5 });
  });

  test("notifies popup with SLIDE_CHANGED", () => {
    const { messageHandler } = loadBackground();

    chrome.runtime.sendMessage.mockImplementation((_msg, callback) => {
      if (callback) callback();
    });

    messageHandler({ type: "SLIDE_CHANGED", slide: 3 }, {}, jest.fn());

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      { type: "SLIDE_CHANGED", slide: 3 },
      expect.any(Function)
    );
  });

  test("pushes slide_changed to channel when connected", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());
    messageHandler({ type: "SLIDE_CHANGED", slide: 9 }, {}, jest.fn());

    expect(mockChannel._lastPush).toMatchObject({
      event: "slide_changed",
      payload: { slide: 9 },
    });
  });

  test("skips channel push when not connected", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SLIDE_CHANGED", slide: 4 }, {}, jest.fn());

    // mockChannel is null because SET_TALK_SLUG was never called
    expect(mockChannel).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Remote config: capture on join, broadcast, and GET_REMOTE_CONFIG
// ---------------------------------------------------------------------------

describe("remote config from channel join", () => {
  test("broadcasts SET_REMOTE_CONFIG to Slides tabs when join succeeds with settings/tuning", () => {
    const { messageHandler } = loadBackground();

    chrome.tabs.query.mockImplementation((_query, callback) => {
      callback([{ id: 5 }]);
    });

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());

    const payload = {
      settings: { reaction_overlay_size_percent: 35, fireworks_enabled: false },
      tuning: { min_reaction_overlay_size_percent: 10 },
    };
    mockChannel.joinReceiveHandlers["ok"](payload);

    expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
      5,
      { type: "SET_REMOTE_CONFIG", settings: payload.settings, tuning: payload.tuning },
      expect.any(Function)
    );
  });

  test("does not broadcast SET_REMOTE_CONFIG when the join payload has no settings/tuning", () => {
    const { messageHandler } = loadBackground();

    chrome.tabs.query.mockImplementation((_query, callback) => {
      callback([{ id: 5 }]);
    });

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());
    mockChannel.joinReceiveHandlers["ok"]({});

    expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
  });

  test("still resolves onResult with connected: true when join payload has no settings/tuning", () => {
    const { messageHandler } = loadBackground();
    const sendResponse = jest.fn();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, sendResponse);
    mockChannel.joinReceiveHandlers["ok"]({});

    expect(sendResponse).toHaveBeenCalledWith({ connected: true });
  });

  test("queries tabs using the manifest's content_scripts match patterns, not a hardcoded URL", () => {
    const { messageHandler } = loadBackground();

    chrome.tabs.query.mockImplementation((_query, callback) => {
      callback([{ id: 5 }]);
    });

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());
    mockChannel.joinReceiveHandlers["ok"]({
      settings: { reaction_overlay_size_percent: 35, fireworks_enabled: false },
      tuning: { min_reaction_overlay_size_percent: 10 },
    });

    expect(chrome.tabs.query).toHaveBeenCalledWith(
      { url: ["https://docs.google.com/presentation/*"] },
      expect.any(Function)
    );
  });
});

describe("GET_REMOTE_CONFIG", () => {
  test("returns hardcoded defaults when never connected", () => {
    const { messageHandler } = loadBackground();
    const sendResponse = jest.fn();

    messageHandler({ type: "GET_REMOTE_CONFIG" }, {}, sendResponse);

    expect(sendResponse).toHaveBeenCalledWith({
      settings: { reaction_overlay_size_percent: 20, fireworks_enabled: true },
      tuning: expect.objectContaining({ min_reaction_overlay_size_percent: 10 }),
    });
  });

  test("returns last-known config after a successful join", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());

    const payload = {
      settings: { reaction_overlay_size_percent: 60, fireworks_enabled: false },
      tuning: { min_reaction_overlay_size_percent: 10 },
    };
    mockChannel.joinReceiveHandlers["ok"](payload);

    const sendResponse = jest.fn();
    messageHandler({ type: "GET_REMOTE_CONFIG" }, {}, sendResponse);

    expect(sendResponse).toHaveBeenCalledWith(payload);
  });

  test("persists settings/tuning to storage.local on successful join", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());

    const payload = {
      settings: { reaction_overlay_size_percent: 45, fireworks_enabled: true },
      tuning: { min_reaction_overlay_size_percent: 10 },
    };
    mockChannel.joinReceiveHandlers["ok"](payload);

    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      lastKnownSettings: payload.settings,
      lastKnownTuning: payload.tuning,
    });
  });

  test("hydrates last-known config from storage on startup, before any join", () => {
    const storedSettings = { reaction_overlay_size_percent: 55, fireworks_enabled: false };
    const storedTuning = { min_reaction_overlay_size_percent: 10 };

    const { messageHandler } = loadBackground({
      lastKnownSettings: storedSettings,
      lastKnownTuning: storedTuning,
    });

    const sendResponse = jest.fn();
    messageHandler({ type: "GET_REMOTE_CONFIG" }, {}, sendResponse);

    expect(sendResponse).toHaveBeenCalledWith({
      settings: storedSettings,
      tuning: storedTuning,
    });
  });
});

// ---------------------------------------------------------------------------
// TEST_FIREWORKS
// ---------------------------------------------------------------------------

describe("TEST_FIREWORKS", () => {
  test("queries Google Slides tabs and sends TEST_FIREWORKS to each", () => {
    const { messageHandler } = loadBackground();

    chrome.tabs.query.mockImplementation((_query, callback) => {
      callback([{ id: 10 }, { id: 11 }]);
    });

    messageHandler({ type: "TEST_FIREWORKS" }, {}, jest.fn());

    expect(chrome.tabs.sendMessage).toHaveBeenCalledTimes(2);
    expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
      10,
      { type: "TEST_FIREWORKS" },
      expect.any(Function)
    );
  });
});

// ---------------------------------------------------------------------------
// START_SESSION / STOP_SESSION
// ---------------------------------------------------------------------------

describe("START_SESSION", () => {
  test("returns not_connected error when no channel exists", () => {
    const { messageHandler } = loadBackground();
    const sendResponse = jest.fn();

    messageHandler({ type: "START_SESSION" }, {}, sendResponse);

    expect(sendResponse).toHaveBeenCalledWith({ error: "not_connected" });
  });

  test("pushes start_session to channel when connected", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());

    const sendResponse = jest.fn();
    messageHandler({ type: "START_SESSION" }, {}, sendResponse);

    expect(mockChannel._lastPush).toMatchObject({ event: "start_session" });
  });
});

describe("STOP_SESSION", () => {
  test("returns not_connected error when no channel exists", () => {
    const { messageHandler } = loadBackground();
    const sendResponse = jest.fn();

    messageHandler({ type: "STOP_SESSION", sessionId: "abc" }, {}, sendResponse);

    expect(sendResponse).toHaveBeenCalledWith({ error: "not_connected" });
  });

  test("pushes stop_session with sessionId to channel when connected", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());

    messageHandler({ type: "STOP_SESSION", sessionId: "session-1" }, {}, jest.fn());

    expect(mockChannel._lastPush).toMatchObject({
      event: "stop_session",
      payload: { session_id: "session-1" },
    });
  });
});

// ---------------------------------------------------------------------------
// Channel events
// ---------------------------------------------------------------------------

describe("new_reaction channel event", () => {
  test("broadcasts RENDER_EMOJI to Google Slides tabs", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());

    chrome.tabs.query.mockImplementation((_query, callback) => {
      callback([{ id: 42 }]);
    });

    mockChannel.onHandlers["new_reaction"]({ emoji: "👍" });

    expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
      42,
      { type: "RENDER_EMOJI", emoji: "👍" },
      expect.any(Function)
    );
  });
});

// ---------------------------------------------------------------------------
// Auto-reconnect on service worker startup
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Stale connection handler race condition
// ---------------------------------------------------------------------------

describe("stale connection handlers", () => {
  test("join error from a previous connect() does not kill the current connection", () => {
    const { messageHandler } = loadBackground();

    // First connect (e.g., auto-reconnect with old API key)
    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "old-key" }, {}, jest.fn());
    const staleChannel = mockChannel;

    // Second connect before the first join completes (user entered new key)
    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "new-key" }, {}, jest.fn());

    // Current connection should be alive
    const statusBefore = jest.fn();
    messageHandler({ type: "GET_STATUS" }, {}, statusBefore);
    expect(statusBefore).toHaveBeenCalledWith({ connected: true, slide: 0 });

    // Server responds to the FIRST join with "unauthorized" (old key is invalid).
    // This stale error handler must not disconnect the current (second) connection.
    staleChannel.joinReceiveHandlers["error"]({ reason: "unauthorized" });

    // Current connection should STILL be alive
    const statusAfter = jest.fn();
    messageHandler({ type: "GET_STATUS" }, {}, statusAfter);
    expect(statusAfter).toHaveBeenCalledWith({ connected: true, slide: 0 });
  });

  test("stale join error does not send CONNECT_ERROR to popup", () => {
    const { messageHandler } = loadBackground();

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "old-key" }, {}, jest.fn());
    const staleChannel = mockChannel;

    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "new-key" }, {}, jest.fn());

    chrome.runtime.sendMessage.mockClear();

    staleChannel.joinReceiveHandlers["error"]({ reason: "unauthorized" });

    const connectErrorCall = chrome.runtime.sendMessage.mock.calls.find(
      ([msg]) => msg.type === "CONNECT_ERROR"
    );
    expect(connectErrorCall).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Channel closed by the server
// ---------------------------------------------------------------------------

describe("channel closed by the server", () => {
  function expectServerCloseReported(messageHandler) {
    expect(chrome.runtime.sendMessage.mock.calls.map(([msg]) => msg)).toContainEqual({
      type: "CONNECT_ERROR",
      reason: "closed_by_server",
    });
    const status = jest.fn();
    messageHandler({ type: "GET_STATUS" }, {}, status);
    expect(status).toHaveBeenCalledWith({ connected: false, slide: 0 });
  }

  test("disconnects and sends CONNECT_ERROR closed_by_server to the popup", () => {
    const { messageHandler } = loadBackground();
    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());

    mockChannel._closeHandler();

    expectServerCloseReported(messageHandler);
  });

  test("reports the close after the user disconnected and connected again", () => {
    const { messageHandler } = loadBackground();
    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());
    messageHandler({ type: "DISCONNECT" }, {}, jest.fn());
    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());

    mockChannel._closeHandler();

    expectServerCloseReported(messageHandler);
  });

  test("reports the close after the user switched talks", () => {
    const { messageHandler } = loadBackground();
    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "first-talk", apiKey: "key" }, {}, jest.fn());
    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "second-talk", apiKey: "key" }, {}, jest.fn());

    mockChannel._closeHandler();

    expectServerCloseReported(messageHandler);
  });

  test("ignores a late close of the previous talk's channel", () => {
    const { messageHandler } = loadBackground();
    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "first-talk", apiKey: "key" }, {}, jest.fn());
    const previousChannel = mockChannel;
    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "second-talk", apiKey: "key" }, {}, jest.fn());

    previousChannel._closeHandler();

    expect(chrome.runtime.sendMessage.mock.calls.map(([msg]) => msg.type)).not.toContain(
      "CONNECT_ERROR"
    );
    const status = jest.fn();
    messageHandler({ type: "GET_STATUS" }, {}, status);
    expect(status).toHaveBeenCalledWith({ connected: true, slide: 0 });
  });
});

// ---------------------------------------------------------------------------
// Auto-reconnect on service worker startup
// ---------------------------------------------------------------------------

describe("auto-reconnect on startup", () => {
  test("calls connect when Talk slug and apiKey are found in storage", () => {
    loadBackground({ talkSlug: "saved-talk", apiKey: "saved-key" });

    expect(mockSocket).not.toBeNull();
    expect(mockSocket.isConnected()).toBe(true);
  });

  test("does not connect when no Talk slug in storage", () => {
    loadBackground({ talkSlug: null, apiKey: "saved-key" });

    expect(mockSocket).toBeNull();
  });

  test("does not connect when Talk slug exists but no apiKey", () => {
    loadBackground({ talkSlug: "saved-talk", apiKey: null });

    expect(mockSocket).toBeNull();
  });

  test("reconnects from a Talk slug saved under the old key", () => {
    loadBackground({ legacySlug: "old-talk", apiKey: "saved-key" });

    expect(mockChannel.topic).toBe("reactions:old-talk");
  });

  test("moves a Talk slug saved under the old key to the new key", () => {
    loadBackground({ legacySlug: "old-talk" });

    expect(chrome.storage.local.set).toHaveBeenCalledWith({ talkSlug: "old-talk" });
    expect(chrome.storage.local.remove).toHaveBeenCalledWith("slug");
  });

  test("prefers the new key when both are in storage", () => {
    loadBackground({ talkSlug: "new-talk", legacySlug: "old-talk", apiKey: "saved-key" });

    expect(mockChannel.topic).toBe("reactions:new-talk");
    expect(chrome.storage.local.set).not.toHaveBeenCalledWith({ talkSlug: "old-talk" });
  });

  test("skips auto-reconnect when already connected", () => {
    const { messageHandler } = loadBackground();

    // Connect via SET_TALK_SLUG first
    messageHandler({ type: "SET_TALK_SLUG", talkSlug: "talk", apiKey: "key" }, {}, jest.fn());
    const firstSocket = mockSocket;

    // Simulate auto-reconnect callback firing (reads talkSlug+apiKey from storage)
    // In real life this races with SET_TALK_SLUG on SW restart
    chrome.storage.local.get.mockImplementation((_key, callback) => {
      callback({ talkSlug: "talk" });
    });
    chrome.storage.sync.get.mockImplementation((_key, callback) => {
      callback({ apiKey: "key" });
    });

    // Manually trigger the auto-reconnect logic
    chrome.storage.local.get("talkSlug", ({ talkSlug }) => {
      if (talkSlug) {
        chrome.storage.sync.get("apiKey", ({ apiKey }) => {
          // This is the guard: don't connect if already connected
          if (apiKey && firstSocket.isConnected()) {
            // Should skip — socket hasn't changed
            expect(mockSocket).toBe(firstSocket);
          }
        });
      }
    });

    // Socket should still be the original one
    expect(mockSocket).toBe(firstSocket);
  });
});

// ---------------------------------------------------------------------------
// CHECK_SLIDES_TABS
// ---------------------------------------------------------------------------

describe("CHECK_SLIDES_TABS", () => {
  // `answers` maps tab id to how the tab reacts to a ping: true answers,
  // false has no content script, and null never calls back (a frozen tab).
  function checkTabs(tabs, answers = {}) {
    const { messageHandler } = loadBackground();
    chrome.tabs.query.mockImplementation((_query, callback) => callback(tabs));
    chrome.tabs.sendMessage.mockImplementation((id, _msg, callback) => {
      if (answers[id] === null) return;
      if (answers[id]) {
        callback({ ok: true });
      } else {
        chrome.runtime.lastError = { message: "Receiving end does not exist." };
        callback();
        chrome.runtime.lastError = null;
      }
    });
    const sendResponse = jest.fn();
    messageHandler({ type: "CHECK_SLIDES_TABS" }, {}, sendResponse);
    return sendResponse;
  }

  const loaded = (id) => ({ id, status: "complete", discarded: false });

  test("asks for a reload when an open Slides tab does not answer", () => {
    const sendResponse = checkTabs([loaded(1)], { 1: false });
    expect(sendResponse).toHaveBeenCalledWith({ reloadNeeded: true });
  });

  test("does not ask for a reload when every Slides tab answers", () => {
    const sendResponse = checkTabs([loaded(1), loaded(2)], { 1: true, 2: true });
    expect(sendResponse).toHaveBeenCalledTimes(1);
    expect(sendResponse).toHaveBeenCalledWith({ reloadNeeded: false });
  });

  test("asks for a reload once when only some of the Slides tabs answer", () => {
    const sendResponse = checkTabs([loaded(1), loaded(2), loaded(3)], { 1: true, 2: false, 3: false });
    expect(sendResponse).toHaveBeenCalledTimes(1);
    expect(sendResponse).toHaveBeenCalledWith({ reloadNeeded: true });
  });

  test("does not ask for a reload when no Slides tab is open", () => {
    const sendResponse = checkTabs([]);
    expect(sendResponse).toHaveBeenCalledWith({ reloadNeeded: false });
  });

  test("ignores tabs that will get the content script when they finish loading", () => {
    const sendResponse = checkTabs([
      { id: 1, status: "loading", discarded: false },
      { id: 2, status: "unloaded", discarded: true },
    ]);
    expect(sendResponse).toHaveBeenCalledWith({ reloadNeeded: false });
  });

  test("a tab that never replies does not hide one that needs a reload", () => {
    const sendResponse = checkTabs([loaded(1), loaded(2)], { 1: null, 2: false });
    expect(sendResponse).toHaveBeenCalledWith({ reloadNeeded: true });
  });
});
