const FIREWORKS_MIN_COUNT = 5;
const FIREWORKS_MIN_PERCENT = 0.4;
const FIREWORKS_COOLDOWN_MS = 8000;
const FIREWORKS_BURST_COUNT = 16;

const REACTION_OVERLAY_ID = "speechwave-reaction-overlay";

const EMOJI_FLOAT_DURATION_MS = 2500;
// animationend can fail to fire, e.g. when the overlay is re-parented into
// document.fullscreenElement mid-animation (same risk spawnFireworks's own
// safety timeout guards against). This bounds how long a stray span can
// linger before its fallback cleanup forces it out.
const EMOJI_CLEANUP_SAFETY_BUFFER_MS = 500;

// Google renders slide content in an iframe it stacks above regular page
// content. Regardless of that iframe's own z-index, the maximum value beats
// it under normal stacking rules. Fullscreen mode additionally needs the
// top-layer reparenting below. See
// docs/adr/0003-extension-overlay-anchored-to-present-iframe.md in the
// speechwave-live/speechwave repo for why.
const REACTION_OVERLAY_MAX_Z_INDEX = 2147483647;

const DEFAULT_CONFIG = DEFAULT_REMOTE_CONFIG;

let remoteConfig = DEFAULT_CONFIG;

// The backend can deliver a partial {settings, tuning} payload (e.g. a
// hand-edited Speechwave.ExtensionTuning.current/0 during manual testing
// that's missing a key, or a future backend version that hasn't caught up
// with a new tuning knob yet). Merge against DEFAULT_CONFIG's known-good
// values instead of letting `undefined` propagate into pixel math, where it
// would silently produce NaN CSS declarations that get dropped by the
// browser (e.g. losing the overlay's anchoring entirely).
function applyRemoteConfig({ settings, tuning }) {
  remoteConfig = {
    settings: { ...DEFAULT_CONFIG.settings, ...settings },
    tuning: { ...DEFAULT_CONFIG.tuning, ...tuning },
  };
  fireworksEnabled = remoteConfig.settings.fireworks_enabled;
}

// Ratio multiplications like `boxHeight * tuning.emoji_font_size_ratio` can
// land on a binary floating-point value that's off by a trailing epsilon
// (e.g. 100 * 0.14 === 14.000000000000002), which would otherwise leak into
// the rendered CSS pixel value. Round it away.
function round2(n) {
  return Math.round(n * 100) / 100;
}

const inFlight = {};
let fireworksEnabled = DEFAULT_CONFIG.settings.fireworks_enabled;
let fireworksActive = false;
let lastFireworksTime = 0;
let slideInterval = null;
let currentSlide = 0;

const style = document.createElement("style");
style.textContent = `
  @keyframes speechwaveFloat {
    0%   { transform: translateY(0);    opacity: 1; }
    100% { transform: translateY(calc(-1 * var(--rise, 60px))); opacity: 0; }
  }
`;
document.head.appendChild(style);

// Google Slides renders the live presentation inside this iframe (present
// mode, fullscreen or windowed). Anchoring to it (instead of assuming
// slide == viewport) is what makes the overlay track the slide correctly
// in windowed present mode.
function getPresentIframe() {
  return document.querySelector("iframe.punch-present-iframe");
}

// The iframe letterboxes the slide to preserve its aspect ratio (black bars
// above/below or beside it), so the iframe's own rect is not the visible
// slide's rect. The a11y element already used for slide-number tracking
// (see adapters/google_slides.js) happens to be sized/positioned to match
// the visible slide exactly, so we reuse it here instead of guessing at
// the letterbox math ourselves. Its rect is relative to the iframe's own
// viewport, so we offset it by the iframe's own rect to get top-document
// coordinates.
function getSlideRect(iframe) {
  let idoc;
  try {
    idoc = iframe.contentDocument;
  } catch (e) {
    return null; // cross-origin — shouldn't happen for our own present iframe, but don't crash
  }
  if (!idoc) return null;

  const slideEl = idoc.querySelector('.punch-viewer-svgpage-a11yelement[aria-label*="Slide"]');
  if (!slideEl) return null;

  const iframeRect = iframe.getBoundingClientRect();
  const innerRect = slideEl.getBoundingClientRect();
  return {
    left: iframeRect.left + innerRect.left,
    right: iframeRect.left + innerRect.right,
    top: iframeRect.top + innerRect.top,
    bottom: iframeRect.top + innerRect.bottom,
  };
}

// Google Slides' edit view (presenting directly from the editor, no
// Present click) renders the live slide inside this container. Unlike
// present mode's iframe, it needs no separate letterbox sub-rect
// computation — confirmed via real capture that its own bounding rect
// already matches the rendered slide's true bounds to within a 1px
// border inset. See docs/google_slides_dom_assumptions.md's
// "Edit-view investigation" section.
function getEditCanvasRect() {
  const el = document.getElementById("canvas-container");
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? rect : null;
}

function syncReactionOverlayPosition(overlay) {
  const iframe = getPresentIframe();
  const rect = (iframe && (getSlideRect(iframe) || iframe.getBoundingClientRect())) || getEditCanvasRect();
  const tuning = remoteConfig.tuning;

  if (rect) {
    const percent = Math.max(
      remoteConfig.settings.reaction_overlay_size_percent,
      tuning.min_reaction_overlay_size_percent
    );
    const slideWidth = rect.right - rect.left;
    const slideHeight = rect.bottom - rect.top;
    const width = round2(slideWidth * (percent / 100));
    const height = round2(slideHeight * (percent / 100));
    // Clamp margin so the box never overflows the slide's opposite edges —
    // at percent close to 100 there isn't room for the full configured margin.
    const marginX = Math.min(tuning.reaction_overlay_margin_px, slideWidth - width);
    const marginY = Math.min(tuning.reaction_overlay_margin_px, slideHeight - height);

    overlay.style.width = `${width}px`;
    overlay.style.height = `${height}px`;
    overlay.style.left = `${round2(rect.right - width - marginX)}px`;
    overlay.style.top = `${round2(rect.bottom - height - marginY)}px`;
    overlay.style.right = "";
    overlay.style.bottom = "";
    overlay.style.zIndex = REACTION_OVERLAY_MAX_Z_INDEX;
  } else {
    // Neither a present iframe nor an edit-view canvas detected (Google
    // Slides' DOM changed and our selectors stopped matching, or some other
    // unrecognized state). Fall back to sizing off the browser viewport
    // instead of the slide, so the overlay still scales with the user's
    // chosen size and never collapses to 0x0 — degrade gracefully rather
    // than going invisible.
    const percent = Math.max(
      remoteConfig.settings.reaction_overlay_size_percent,
      tuning.min_reaction_overlay_size_percent
    );
    const width = round2(window.innerWidth * (percent / 100));
    const height = round2(window.innerHeight * (percent / 100));

    overlay.style.width = `${width}px`;
    overlay.style.height = `${height}px`;
    overlay.style.left = "";
    overlay.style.top = "";
    overlay.style.right = `${tuning.reaction_overlay_margin_px}px`;
    overlay.style.bottom = `${tuning.reaction_overlay_margin_px}px`;
    overlay.style.zIndex = 999999;
  }
}

function getOrCreateReactionOverlay() {
  let overlay = document.getElementById(REACTION_OVERLAY_ID);
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = REACTION_OVERLAY_ID;
    overlay.style.cssText = [
      "position: fixed",
      "pointer-events: none",
      "overflow: hidden",
    ].join(";");
    document.body.appendChild(overlay);
  }
  syncReactionOverlayPosition(overlay);
  return overlay;
}

// Assumes document.fullscreenElement is safe to appendChild into when
// Google Slides enters fullscreen present mode — true for a wrapping
// element, but NOT for the bare presentation iframe itself (an <iframe>
// never renders light-DOM children appended to it). Whether real Google
// Slides fullscreens the bare iframe or a wrapper is currently unconfirmed
// — see docs/google_slides_dom_assumptions.md, assumption #4. If you
// change this listener, re-run the capture-and-compare procedure in
// docs/manual_tests.md before merging, and update that assumption's row.
document.addEventListener("fullscreenchange", () => {
  const overlay = document.getElementById(REACTION_OVERLAY_ID);
  if (!overlay) return;
  if (document.fullscreenElement) {
    document.fullscreenElement.appendChild(overlay);
  } else {
    document.body.appendChild(overlay);
  }
});

function spawnEmoji(emoji) {
  inFlight[emoji] = (inFlight[emoji] || 0) + 1;

  const overlay = getOrCreateReactionOverlay();
  const boxHeight = parseFloat(overlay.style.height) || 0;
  const tuning = remoteConfig.tuning;

  const el = document.createElement("span");
  el.className = "floating-emoji";
  el.textContent = emoji;
  el.style.cssText = [
    "position: absolute",
    "bottom: 0",
    `left: ${Math.floor(Math.random() * 70)}%`,
    `font-size: ${round2(boxHeight * tuning.emoji_font_size_ratio)}px`,
    `animation: speechwaveFloat ${EMOJI_FLOAT_DURATION_MS}ms ease-out forwards`,
    "pointer-events: none",
  ].join(";");
  el.style.setProperty("--rise", `${round2(boxHeight * tuning.emoji_rise_ratio)}px`);
  overlay.appendChild(el);

  let cleaned = false;
  const cleanupSpan = () => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(safetyTimer);
    el.remove();
    inFlight[emoji] = Math.max(0, (inFlight[emoji] || 0) - 1);
    if (inFlight[emoji] === 0) delete inFlight[emoji];
  };
  el.addEventListener("animationend", cleanupSpan);
  const safetyTimer = setTimeout(cleanupSpan, EMOJI_FLOAT_DURATION_MS + EMOJI_CLEANUP_SAFETY_BUFFER_MS);

  maybeSpawnFireworks(emoji);
}

function maybeSpawnFireworks(emoji) {
  if (!fireworksEnabled) return;
  if (fireworksActive) return;
  if (Date.now() - lastFireworksTime < FIREWORKS_COOLDOWN_MS) return;
  if (window.SpeechwaveFireworks.checkFireworksTrigger(inFlight, emoji, {
    minCount: FIREWORKS_MIN_COUNT,
    minPercent: FIREWORKS_MIN_PERCENT,
  })) {
    spawnFireworks(emoji);
  }
}

function spawnFireworks(emoji) {
  fireworksActive = true;
  lastFireworksTime = Date.now();

  if (FIREWORKS_BURST_COUNT === 0) {
    fireworksActive = false;
    return;
  }

  const overlay = getOrCreateReactionOverlay();
  const boxWidth = parseFloat(overlay.style.width) || 0;
  const boxHeight = parseFloat(overlay.style.height) || 0;
  const tuning = remoteConfig.tuning;
  const cx = round2(boxWidth * tuning.fireworks_center_x_ratio);
  const cy = round2(boxHeight * tuning.fireworks_center_y_ratio);
  const spreadBase = Math.min(boxWidth, boxHeight);
  let remaining = FIREWORKS_BURST_COUNT;
  const safetyTimer = setTimeout(() => { fireworksActive = false; }, 2000);

  for (let i = 0; i < FIREWORKS_BURST_COUNT; i++) {
    const angle = (i / FIREWORKS_BURST_COUNT) * 2 * Math.PI;
    const dist =
      spreadBase * (tuning.fireworks_spread_min_ratio + Math.random() * tuning.fireworks_spread_range_ratio);
    const tx = Math.round(Math.cos(angle) * dist);
    const ty = Math.round(Math.sin(angle) * dist);
    const delay = Math.random() * 300;

    const el = document.createElement("span");
    el.textContent = emoji;
    el.style.cssText = [
      "position: absolute",
      `left: ${cx}px`,
      `top: ${cy}px`,
      `font-size: ${round2(boxHeight * tuning.fireworks_font_size_ratio)}px`,
      "pointer-events: none",
    ].join(";");
    overlay.appendChild(el);

    const anim = el.animate(
      [
        { transform: "translate(0, 0) scale(1)", opacity: 1 },
        { transform: `translate(${tx}px, ${ty}px) scale(0.3)`, opacity: 0 },
      ],
      { duration: 1200, delay, easing: "ease-out", fill: "forwards" }
    );
    anim.addEventListener("finish", () => {
      el.remove();
      remaining--;
      if (remaining === 0) {
        clearTimeout(safetyTimer);
        fireworksActive = false;
      }
    });
  }
}

function startSlideObserver() {
  const registry = window.SpeechwaveAdapterRegistry;
  if (!registry) return;

  const adapter = registry.getAdapter(window.location.href);
  if (!adapter) return;

  function checkSlide() {
    const slide = adapter.getSlide();
    if (slide !== currentSlide) {
      currentSlide = slide;
      chrome.runtime.sendMessage({ type: "SLIDE_CHANGED", slide: currentSlide }, () => {
        void chrome.runtime.lastError;
      });
    }
  }

  checkSlide();
  slideInterval = setInterval(checkSlide, 500);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "RENDER_EMOJI") {
    spawnEmoji(msg.emoji);
  } else if (msg.type === "SET_REMOTE_CONFIG") {
    applyRemoteConfig({ settings: msg.settings, tuning: msg.tuning });
  } else if (msg.type === "PING") {
    // Lets the background tell this tab apart from one that needs a reload
    sendResponse({ ok: true });
  } else if (msg.type === "TEST_FIREWORKS") {
    if (!fireworksActive) {
      const testEmojis = ["❤️", "😂", "👏", "🤯", "🙋🏻", "🎉", "💩", "😮", "🎯"];
      spawnFireworks(testEmojis[Math.floor(Math.random() * testEmojis.length)]);
    }
  }
});

getOrCreateReactionOverlay();
startSlideObserver();

chrome.runtime.sendMessage({ type: "GET_REMOTE_CONFIG" }, (response) => {
  if (chrome.runtime.lastError) return;
  if (response && response.settings && response.tuning) {
    applyRemoteConfig(response);
  }
});
