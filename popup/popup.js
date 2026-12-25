const DEV_MODE = false; // set to true locally for testing

// --- DOM references ---
const setupSection = document.getElementById("setup-section");
const mainSection = document.getElementById("main-section");
const apiKeyInput = document.getElementById("api-key-input");
const saveApiKeyBtn = document.getElementById("save-api-key-btn");

const talkSlugInput = document.getElementById("talk-slug-input");
const connectBtn = document.getElementById("connect-btn");
const dot = document.getElementById("dot");
const statusText = document.getElementById("status-text");
const sessionSection = document.getElementById("session-section");
const sessionStatus = document.getElementById("session-status");
const sessionBtn = document.getElementById("session-btn");
const slideIndicator = document.getElementById("slide-indicator");
const testFireworksBtn = document.getElementById("test-fireworks-btn");
const reloadNotice = document.getElementById("reload-notice");
const errorMsg = document.getElementById("error-msg");
const cancelSetup = document.getElementById("cancel-setup");
const debugToggle = document.getElementById("debug-toggle");

// Messages for the reasons the server gives when it refuses a channel join.
// They arrive two ways: as the reply to the popup's own SET_TALK_SLUG, or as a
// CONNECT_ERROR when the background reconnects on its own. Both share this
// map so the two paths always show the same text.
const CONNECT_ERROR_MESSAGES = {
  not_found: "Talk not found",
  unauthorized: "Invalid API key or you don't own this talk",
  connection_limit_reached: "Too many Speechwave connections on this account. Close one and try again.",
  unsupported_api_version: "This version of the extension is out of date. Update it in the Chrome Web Store.",
  // The background's own reason for any channel close the server starts. That
  // is a regenerated API key or a deleted account, and it can't tell which.
  closed_by_server: "Speechwave ended this connection. If you regenerated your API key, paste the new one.",
};

let currentSessionId = null;
let storedApiKey = null;
let connected = false;

function setError(msg) {
  if (msg) {
    errorMsg.textContent = msg;
    errorMsg.style.display = "block";
  } else {
    errorMsg.textContent = "";
    errorMsg.style.display = "none";
  }
}

function setReloadNotice(visible) {
  reloadNotice.style.display = visible ? "block" : "none";
}

// Ask for a reload if an open Slides tab can't show reactions. See
// checkSlidesTabs in background.js for how that happens.
function checkSlidesTabs() {
  chrome.runtime.sendMessage({ type: "CHECK_SLIDES_TABS" }, (response) => {
    if (chrome.runtime.lastError) return;
    setReloadNotice(connected && Boolean(response?.reloadNeeded));
  });
}

function showSetup() {
  setupSection.style.display = "block";
  mainSection.style.display = "none";
}

function showMain() {
  setupSection.style.display = "none";
  mainSection.style.display = "block";
}

function setStatus(isConnected) {
  connected = isConnected;
  dot.className = "dot" + (isConnected ? " connected" : "");
  statusText.textContent = isConnected ? "Connected" : "Disconnected";
  connectBtn.textContent = isConnected ? "Disconnect" : "Connect";
  sessionSection.style.display = isConnected ? "block" : "none";
  if (!isConnected) setReloadNotice(false);
}

function setSessionUI(active, label) {
  sessionStatus.textContent = active ? label : "No active session";
  sessionBtn.textContent = active ? "Stop Session" : "Start Session";
  sessionBtn.className = active ? "stop" : "";
}

function setSlideIndicator(slide) {
  slideIndicator.textContent = slide > 0 ? `Slide ${slide}` : "Slide —";
}

// --- API key setup ---
document.getElementById("change-api-key-link").addEventListener("click", (e) => {
  e.preventDefault();
  cancelSetup.style.display = "block";
  showSetup();
});

cancelSetup.querySelector("a").addEventListener("click", (e) => {
  e.preventDefault();
  cancelSetup.style.display = "none";
  showMain();
});

const setupError = document.getElementById("setup-error");

saveApiKeyBtn.addEventListener("click", () => {
  const key = apiKeyInput.value.trim();
  if (!key) return;
  if (!/^[0-9a-f]{64}$/i.test(key)) {
    setupError.textContent = "Invalid key format. Keys are 64-character hex strings.";
    setupError.style.display = "block";
    return;
  }
  setupError.style.display = "none";
  chrome.storage.sync.set({ apiKey: key }, () => {
    storedApiKey = key;
    showMain();
    setError(null);
  });
});

// --- Debug logging ---
chrome.storage.local.get({ debugEnabled: false }, ({ debugEnabled }) => {
  debugToggle.checked = debugEnabled;
});

debugToggle.addEventListener("change", () => {
  const enabled = debugToggle.checked;
  chrome.storage.local.set({ debugEnabled: enabled });
  chrome.runtime.sendMessage({ type: "SET_DEBUG", enabled }, () => {
    void chrome.runtime.lastError;
  });
});

if (DEV_MODE) {
  testFireworksBtn.style.display = "block";
  testFireworksBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "TEST_FIREWORKS" }, () => {
      void chrome.runtime.lastError;
    });
  });
  document.getElementById("debug-toggle-label").style.display = "flex";
}

// --- Connect / Disconnect ---
connectBtn.addEventListener("click", () => {
  setError(null);
  if (connected) {
    chrome.runtime.sendMessage({ type: "DISCONNECT" }, (response) => {
      setStatus(false);
      clearSession();
    });
  } else {
    const talkSlug = talkSlugInput.value.trim();
    if (!talkSlug || !storedApiKey) return;
    chrome.runtime.sendMessage({ type: "SET_TALK_SLUG", talkSlug, apiKey: storedApiKey }, (response) => {
      setStatus(response?.connected ?? false);
      if (response?.error) {
        setError(CONNECT_ERROR_MESSAGES[response.error] || "Connection failed");
      }
      if (response?.connected) checkSlidesTabs();
    });
  }
});

// --- Session ---
function clearSession() {
  currentSessionId = null;
  chrome.storage.local.remove(["sessionId", "sessionLabel"]);
  setSessionUI(false);
}

sessionBtn.addEventListener("click", () => {
  setError(null);
  if (currentSessionId) {
    chrome.runtime.sendMessage({ type: "STOP_SESSION", sessionId: currentSessionId }, (response) => {
      if (response?.stopped) {
        clearSession();
      }
    });
  } else {
    chrome.runtime.sendMessage({ type: "START_SESSION" }, (response) => {
      if (response?.session_id) {
        currentSessionId = response.session_id;
        chrome.storage.local.set({ sessionId: response.session_id, sessionLabel: response.label });
        setSessionUI(true, response.label);
        checkSlidesTabs();
      } else if (response?.error) {
        const messages = {
          monthly_session_limit_reached: "Monthly session limit reached",
          not_connected: "Not connected to a talk",
        };
        setError(messages[response.error] || "Could not start session");
      }
    });
  }
});

// --- Init ---
chrome.storage.sync.get(["apiKey"], ({ apiKey }) => {
  if (apiKey) {
    storedApiKey = apiKey;
    showMain();

    // `slug` is the old name of the talkSlug key. The service worker moves the
    // value to the new key, but the popup may open before that has happened.
    chrome.storage.local.get(["talkSlug", "slug", "sessionId", "sessionLabel"], ({ talkSlug, slug: legacySlug, sessionId, sessionLabel }) => {
      const savedTalkSlug = talkSlug || legacySlug;
      if (savedTalkSlug) talkSlugInput.value = savedTalkSlug;
      if (sessionId) {
        currentSessionId = sessionId;
        // No label is saved if the session began before the extension stored it.
        setSessionUI(true, sessionLabel || "Session active");
      }
    });

    chrome.runtime.sendMessage({ type: "GET_STATUS" }, (response) => {
      setStatus(response?.connected ?? false);
      setSlideIndicator(response?.slide ?? 0);
      if (response?.connected) checkSlidesTabs();
    });
  } else {
    showSetup();
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "SLIDE_CHANGED") {
    setSlideIndicator(msg.slide);
  } else if (msg.type === "CONNECT_ERROR") {
    setError(CONNECT_ERROR_MESSAGES[msg.reason] || "Connection failed");
    setStatus(false);
  }
});
