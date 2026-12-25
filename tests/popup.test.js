const fs = require("fs");
const path = require("path");

const POPUP_HTML = `
  <div id="setup-section" style="display:none">
    <input id="api-key-input" type="text" />
    <div id="setup-error" style="display:none"></div>
    <button id="save-api-key-btn">Save Key</button>
    <div id="cancel-setup" style="display:none"><a href="#">Cancel</a></div>
  </div>
  <div id="main-section" style="display:none">
    <div id="dot"></div>
    <span id="status-text">Disconnected</span>
    <input id="talk-slug-input" type="text" />
    <button id="connect-btn">Connect</button>
    <div id="error-msg" style="display:none"></div>
    <div id="session-section" style="display:none">
      <div id="reload-notice" style="display:none">Reload your Google Slides tab so reactions can appear.</div>
      <div id="slide-indicator">Slide —</div>
      <div id="session-status">No active session</div>
      <button id="session-btn">Start Session</button>
    </div>
    <button id="test-fireworks-btn" style="display:none">Test</button>
    <label id="debug-toggle-label" style="display:none">
      <input type="checkbox" id="debug-toggle" />
    </label>
    <a id="change-api-key-link" href="#">Change API key</a>
  </div>
`;

const POPUP_JS = fs.readFileSync(
  path.join(__dirname, "../popup/popup.js"),
  "utf8"
);

// popup.js hardcodes `const DEV_MODE = true/false;`, flipped in place on
// disk by bin/dev_mode_on|off for local manual testing. Tests must not
// depend on whichever value a developer happens to have left checked out —
// force it explicitly per test instead, so the suite is deterministic and
// the dev-mode branch actually gets exercised regardless of local state.
function popupSourceWithDevMode(devMode) {
  if (!/^const DEV_MODE = (true|false);/m.test(POPUP_JS)) {
    throw new Error("Could not find `const DEV_MODE = true/false;` in popup.js to override");
  }
  return POPUP_JS.replace(/^const DEV_MODE = (true|false);/m, `const DEV_MODE = ${devMode};`);
}

function loadPopup({ apiKey = null, localData = {}, devMode = false, connected = false, reloadNeeded = false } = {}) {
  chrome.storage.sync.get.mockImplementation((keys, callback) => {
    if (Array.isArray(keys)) {
      callback(apiKey ? { apiKey } : {});
    } else {
      callback({});
    }
  });

  // Like Chrome, return only the keys that were asked for.
  chrome.storage.local.get.mockImplementation((keys, callback) => {
    const names = Array.isArray(keys) ? keys : Object.keys(keys);
    callback(Object.fromEntries(names.filter((n) => n in localData).map((n) => [n, localData[n]])));
  });

  chrome.runtime.sendMessage.mockImplementation((msg, callback) => {
    if (callback && msg.type === "GET_STATUS") {
      callback({ connected, slide: 0 });
    }
    if (callback && msg.type === "CHECK_SLIDES_TABS") {
      callback({ reloadNeeded });
    }
  });

  let messageHandler;
  chrome.runtime.onMessage.addListener.mockImplementation((handler) => {
    messageHandler = handler;
  });

  // eslint-disable-next-line no-eval
  eval(popupSourceWithDevMode(devMode));

  return { messageHandler };
}

beforeEach(() => {
  document.body.innerHTML = POPUP_HTML;
  jest.resetAllMocks();
});

describe("initialization", () => {
  test("shows setup section when no API key is stored", () => {
    loadPopup({ apiKey: null });
    expect(document.getElementById("setup-section").style.display).toBe(
      "block"
    );
    expect(document.getElementById("main-section").style.display).toBe("none");
  });

  test("shows main section when API key exists", () => {
    loadPopup({ apiKey: "test-key" });
    expect(document.getElementById("main-section").style.display).toBe(
      "block"
    );
    expect(document.getElementById("setup-section").style.display).toBe(
      "none"
    );
  });

  test("restores Talk slug from local storage when API key exists", () => {
    loadPopup({ apiKey: "test-key", localData: { talkSlug: "my-talk" } });
    expect(document.getElementById("talk-slug-input").value).toBe("my-talk");
  });

  test("restores a Talk slug saved under the old key", () => {
    loadPopup({ apiKey: "test-key", localData: { slug: "old-talk" } });
    expect(document.getElementById("talk-slug-input").value).toBe("old-talk");
  });
});

describe("saving API key", () => {
  const VALID_KEY = "a".repeat(64);

  test("saves key to sync storage and transitions to main section", () => {
    loadPopup({ apiKey: null });
    document.getElementById("api-key-input").value = VALID_KEY;

    chrome.storage.sync.set.mockImplementation((_data, callback) => {
      callback();
    });

    document.getElementById("save-api-key-btn").click();

    expect(chrome.storage.sync.set).toHaveBeenCalledWith(
      { apiKey: VALID_KEY },
      expect.any(Function)
    );
    expect(document.getElementById("main-section").style.display).toBe(
      "block"
    );
    expect(document.getElementById("setup-section").style.display).toBe(
      "none"
    );
  });

  test("does not save when input is empty", () => {
    loadPopup({ apiKey: null });
    document.getElementById("api-key-input").value = "";
    document.getElementById("save-api-key-btn").click();
    expect(chrome.storage.sync.set).not.toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: expect.anything() }),
      expect.any(Function)
    );
  });

  test("rejects keys that are not 64-char hex strings", () => {
    loadPopup({ apiKey: null });
    document.getElementById("api-key-input").value = "not-a-valid-key";
    document.getElementById("save-api-key-btn").click();

    expect(chrome.storage.sync.set).not.toHaveBeenCalled();
    expect(document.getElementById("setup-error").style.display).toBe("block");
  });
});

describe("connect button", () => {
  test("sends SET_TALK_SLUG with Talk slug and stored API key", () => {
    loadPopup({ apiKey: "stored-key" });
    document.getElementById("talk-slug-input").value = "my-talk";

    chrome.runtime.sendMessage.mockImplementation((msg, callback) => {
      if (msg.type === "SET_TALK_SLUG" && callback) callback({ connected: true });
      if (msg.type === "GET_STATUS" && callback)
        callback({ connected: false, slide: 0 });
    });

    document.getElementById("connect-btn").click();

    const setTalkSlugCall = chrome.runtime.sendMessage.mock.calls.find(
      ([msg]) => msg.type === "SET_TALK_SLUG"
    );
    expect(setTalkSlugCall).toBeDefined();
    expect(setTalkSlugCall[0]).toMatchObject({
      type: "SET_TALK_SLUG",
      talkSlug: "my-talk",
      apiKey: "stored-key",
    });
  });

  test("updates status text on successful connect", () => {
    loadPopup({ apiKey: "stored-key" });
    document.getElementById("talk-slug-input").value = "my-talk";

    chrome.runtime.sendMessage.mockImplementation((msg, callback) => {
      if (callback) callback(msg.type === "SET_TALK_SLUG" ? { connected: true } : { connected: false, slide: 0 });
    });

    document.getElementById("connect-btn").click();

    expect(document.getElementById("status-text").textContent).toBe(
      "Connected"
    );
  });

  test("does nothing when Talk slug is empty", () => {
    loadPopup({ apiKey: "stored-key" });
    document.getElementById("talk-slug-input").value = "";
    document.getElementById("connect-btn").click();

    const setTalkSlugCall = chrome.runtime.sendMessage.mock.calls.find(
      ([msg]) => msg.type === "SET_TALK_SLUG"
    );
    expect(setTalkSlugCall).toBeUndefined();
  });
});

describe("session management", () => {
  test("START_SESSION shows error when not connected", () => {
    loadPopup({ apiKey: "key" });

    chrome.runtime.sendMessage.mockImplementation((msg, callback) => {
      if (msg.type === "START_SESSION" && callback)
        callback({ error: "not_connected" });
      if (msg.type === "GET_STATUS" && callback)
        callback({ connected: false, slide: 0 });
    });

    document.getElementById("session-btn").click();

    expect(document.getElementById("error-msg").textContent).toBe(
      "Not connected to a talk"
    );
  });
});

describe("reopening the popup during a session", () => {
  let stored;

  // Opens a fresh popup over `stored`, which outlives it the way
  // chrome.storage.local does. Like Chrome, get returns only the keys asked for
  // (but it does not fill in defaults).
  function openPopup() {
    chrome.storage.sync.get.mockImplementation((_keys, callback) => callback({ apiKey: "test-key" }));
    chrome.storage.local.get.mockImplementation((keys, callback) => {
      const names = Array.isArray(keys) ? keys : Object.keys(keys);
      callback(Object.fromEntries(names.filter((k) => k in stored).map((k) => [k, stored[k]])));
    });
    chrome.storage.local.set.mockImplementation((items) => Object.assign(stored, items));
    chrome.storage.local.remove.mockImplementation((keys) => {
      [].concat(keys).forEach((k) => delete stored[k]);
    });
    const replies = {
      GET_STATUS: { connected: true, slide: 0 },
      CHECK_SLIDES_TABS: { reloadNeeded: false },
      START_SESSION: { session_id: 3, label: "Session 3" },
      STOP_SESSION: { stopped: true },
      DISCONNECT: {},
    };
    chrome.runtime.sendMessage.mockImplementation((msg, callback) => callback?.(replies[msg.type]));

    document.body.innerHTML = POPUP_HTML;
    // eslint-disable-next-line no-eval
    eval(popupSourceWithDevMode(false));
  }

  const click = (id) => document.getElementById(id).click();
  const sessionStatus = () => document.getElementById("session-status").textContent;

  beforeEach(() => {
    stored = {};
  });

  test("still shows the session's label", () => {
    openPopup();
    click("session-btn");
    expect(sessionStatus()).toBe("Session 3");

    openPopup();
    expect(sessionStatus()).toBe("Session 3");
  });

  test("falls back to 'Session active' when no label was saved", () => {
    stored = { sessionId: 3 };
    openPopup();
    expect(sessionStatus()).toBe("Session active");
  });

  test.each([
    ["stopping the session", "session-btn"],
    ["disconnecting", "connect-btn"],
  ])("%s forgets the saved session", (_action, buttonId) => {
    stored = { sessionId: 3, sessionLabel: "Session 3" };
    openPopup();
    click(buttonId);
    expect(stored).toEqual({});

    openPopup();
    expect(sessionStatus()).toBe("No active session");
  });
});

describe("refusal reasons (API version 2)", () => {
  const CONNECTION_LIMIT_MESSAGE =
    "Too many Speechwave connections on this account. Close one and try again.";
  const UPDATE_MESSAGE =
    "This version of the extension is out of date. Update it in the Chrome Web Store.";

  function clickConnectAndReply(reply) {
    loadPopup({ apiKey: "stored-key" });
    document.getElementById("talk-slug-input").value = "my-talk";
    chrome.runtime.sendMessage.mockImplementation((msg, callback) => {
      if (msg.type === "SET_TALK_SLUG" && callback) callback(reply);
    });
    document.getElementById("connect-btn").click();
  }

  test("a connect reply of connection_limit_reached shows the connection limit message", () => {
    clickConnectAndReply({ connected: false, error: "connection_limit_reached" });

    expect(document.getElementById("error-msg").textContent).toBe(CONNECTION_LIMIT_MESSAGE);
  });

  test("CONNECT_ERROR connection_limit_reached shows the connection limit message", () => {
    const { messageHandler } = loadPopup({ apiKey: "key" });

    messageHandler({ type: "CONNECT_ERROR", reason: "connection_limit_reached" });

    expect(document.getElementById("error-msg").textContent).toBe(CONNECTION_LIMIT_MESSAGE);
  });

  test("a connect reply of unsupported_api_version tells the user to update the extension", () => {
    clickConnectAndReply({ connected: false, error: "unsupported_api_version" });

    expect(document.getElementById("error-msg").textContent).toBe(UPDATE_MESSAGE);
  });

  test("CONNECT_ERROR unsupported_api_version tells the user to update the extension", () => {
    const { messageHandler } = loadPopup({ apiKey: "key" });

    messageHandler({ type: "CONNECT_ERROR", reason: "unsupported_api_version" });

    expect(document.getElementById("error-msg").textContent).toBe(UPDATE_MESSAGE);
  });

  test("a START_SESSION error of monthly_session_limit_reached shows the monthly limit message", () => {
    loadPopup({ apiKey: "key" });
    chrome.runtime.sendMessage.mockImplementation((msg, callback) => {
      if (msg.type === "START_SESSION" && callback)
        callback({ error: "monthly_session_limit_reached" });
    });

    document.getElementById("session-btn").click();

    expect(document.getElementById("error-msg").textContent).toBe(
      "Monthly session limit reached"
    );
  });
});

describe("incoming messages", () => {
  test("CONNECT_ERROR shows error message and sets disconnected status", () => {
    const { messageHandler } = loadPopup({ apiKey: "key" });

    messageHandler({ type: "CONNECT_ERROR", reason: "unauthorized" });

    expect(document.getElementById("error-msg").textContent).toBe(
      "Invalid API key or you don't own this talk"
    );
    expect(document.getElementById("status-text").textContent).toBe(
      "Disconnected"
    );
  });

  // The server closes the channel the same way for a regenerated API key and
  // a deleted account, so the text must be true in both cases.
  test("CONNECT_ERROR closed_by_server says Speechwave ended the connection", () => {
    const { messageHandler } = loadPopup({ apiKey: "key" });

    messageHandler({ type: "CONNECT_ERROR", reason: "closed_by_server" });

    expect(document.getElementById("error-msg").textContent).toBe(
      "Speechwave ended this connection. If you regenerated your API key, paste the new one."
    );
  });

  test("CONNECT_ERROR with unknown reason shows generic message", () => {
    const { messageHandler } = loadPopup({ apiKey: "key" });

    messageHandler({ type: "CONNECT_ERROR", reason: "something_weird" });

    expect(document.getElementById("error-msg").textContent).toBe(
      "Connection failed"
    );
  });

  test("SLIDE_CHANGED updates slide indicator", () => {
    const { messageHandler } = loadPopup({ apiKey: "key" });

    messageHandler({ type: "SLIDE_CHANGED", slide: 7 });

    expect(document.getElementById("slide-indicator").textContent).toBe(
      "Slide 7"
    );
  });

  test("SLIDE_CHANGED with slide 0 shows dash", () => {
    const { messageHandler } = loadPopup({ apiKey: "key" });

    messageHandler({ type: "SLIDE_CHANGED", slide: 0 });

    expect(document.getElementById("slide-indicator").textContent).toBe(
      "Slide —"
    );
  });
});

describe("dev mode", () => {
  test("keeps the test-fireworks button and debug toggle hidden when dev mode is disabled", () => {
    loadPopup({ apiKey: "key", devMode: false });

    expect(document.getElementById("test-fireworks-btn").style.display).toBe("none");
    expect(document.getElementById("debug-toggle-label").style.display).toBe("none");
  });

  test("reveals the test-fireworks button and debug toggle when dev mode is enabled", () => {
    loadPopup({ apiKey: "key", devMode: true });

    expect(document.getElementById("test-fireworks-btn").style.display).toBe("block");
    expect(document.getElementById("debug-toggle-label").style.display).toBe("flex");
  });

  test("clicking the test-fireworks button sends a TEST_FIREWORKS message", () => {
    loadPopup({ apiKey: "key", devMode: true });
    chrome.runtime.sendMessage.mockClear();

    document.getElementById("test-fireworks-btn").click();

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      { type: "TEST_FIREWORKS" },
      expect.any(Function)
    );
  });
});

describe("change API key link", () => {
  test("shows setup section when clicked", () => {
    loadPopup({ apiKey: "existing-key" });

    document.getElementById("change-api-key-link").click();

    expect(document.getElementById("setup-section").style.display).toBe(
      "block"
    );
    expect(document.getElementById("main-section").style.display).toBe("none");
  });
});

describe("reload notice for Slides tabs without a content script", () => {
  const RELOAD_MESSAGE = "Reload your Google Slides tab so reactions can appear.";
  const notice = () => document.getElementById("reload-notice");

  // Returns a function that changes what the background says about the tabs.
  function openPopup({ reloadNeeded, connectReply = { connected: true }, startReply = { session_id: 1, label: "Session 1" } }) {
    loadPopup({ apiKey: "stored-key" });
    document.getElementById("talk-slug-input").value = "my-talk";
    const replies = {
      SET_TALK_SLUG: connectReply,
      START_SESSION: startReply,
      DISCONNECT: { connected: false },
      CHECK_SLIDES_TABS: { reloadNeeded },
    };
    chrome.runtime.sendMessage.mockImplementation((msg, callback) => {
      if (callback) callback(replies[msg.type]);
    });
    return (value) => { replies.CHECK_SLIDES_TABS = { reloadNeeded: value }; };
  }

  const clickConnect = () => document.getElementById("connect-btn").click();
  const clickSession = () => document.getElementById("session-btn").click();

  test("shows after connecting when a tab needs a reload", () => {
    openPopup({ reloadNeeded: true });
    clickConnect();
    expect(notice().textContent).toBe(RELOAD_MESSAGE);
    expect(notice().style.display).toBe("block");
    expect(document.getElementById("status-text").textContent).toBe("Connected");
  });

  // After an update the background reconnects on its own, so the popup can
  // open already connected, with nothing to click.
  test("shows when the popup opens already connected and a tab needs a reload", () => {
    loadPopup({ apiKey: "stored-key", connected: true, reloadNeeded: true });
    expect(notice().style.display).toBe("block");
  });

  test("stays hidden when the popup opens disconnected", () => {
    loadPopup({ apiKey: "stored-key", connected: false, reloadNeeded: true });
    expect(notice().style.display).toBe("none");
  });

  test("stays hidden after connecting when every tab is live", () => {
    openPopup({ reloadNeeded: false });
    clickConnect();
    expect(notice().style.display).toBe("none");
  });

  test("shows after starting a session when a tab needs a reload", () => {
    const setReloadNeeded = openPopup({ reloadNeeded: false });
    clickConnect();
    setReloadNeeded(true);
    clickSession();
    expect(notice().style.display).toBe("block");
    expect(document.getElementById("session-status").textContent).toBe("Session 1");
  });

  test("goes away on session start once the tab has been reloaded", () => {
    const setReloadNeeded = openPopup({ reloadNeeded: true });
    clickConnect();
    setReloadNeeded(false);
    clickSession();
    expect(notice().style.display).toBe("none");
  });

  test("goes away on disconnect", () => {
    openPopup({ reloadNeeded: true });
    clickConnect();
    clickConnect();
    expect(notice().style.display).toBe("none");
  });

  test("stays hidden when connecting fails", () => {
    openPopup({ reloadNeeded: true, connectReply: { connected: false, error: "not_found" } });
    clickConnect();
    expect(notice().style.display).toBe("none");
    expect(document.getElementById("error-msg").textContent).toBe("Talk not found");
  });
});
