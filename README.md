# Speechwave Chrome extension

Chrome Manifest V3 extension that draws live emoji reactions over Google Slides for Speechwave talks.

## Overview

The extension connects to a running [Speechwave](https://github.com/speechwave-live/speechwave) talk and draws live emoji reactions over Google Slides in the reaction overlay. It tracks the current slide number and sends it to the server so reactions can be stamped with slide context.

### How it works

The extension has three parts.

**Popup** (`popup/popup.html` + `popup/popup.js`). The UI shown when you click the extension icon. The speaker enters their API key once, then a talk slug, and clicks Connect. All messages go to the service worker via `chrome.runtime.sendMessage`.

**Service worker** (`background/background.js`). Owns the Phoenix WebSocket connection and channel. It runs independently of any tab, so connecting doesn't require a Google Slides tab to be open. It routes messages between the popup and content scripts, and pushes slide changes to the server.

**Content script** (`content/content.js`). Injected into Google Slides pages only. Manages the reaction overlay, runs slide number detection, and renders emojis and fireworks when the service worker forwards reactions.

```text
Popup UI                Service Worker              Content Script
(enters Talk slug, <->  (Phoenix Socket,        ->  (reaction overlay, emojis,
 shows status)           channel, routing)       <-   slide detection)
                              |
                              v
                     Speechwave Server
                     ReactionChannel
```

Message flow:

- Popup to service worker: `SET_TALK_SLUG`, `GET_STATUS`, `START_SESSION`, `STOP_SESSION`, `CHECK_SLIDES_TABS`, `TEST_FIREWORKS`
- Service worker to popup: `SLIDE_CHANGED`, `CONNECT_ERROR`
- Service worker to content scripts (Slides tabs only): `RENDER_EMOJI`, `SET_REMOTE_CONFIG`, `PING`, `TEST_FIREWORKS`
- Content script to service worker: `SLIDE_CHANGED`, `GET_REMOTE_CONFIG`

### Fireworks

When the audience converges on a single emoji, a radial burst animation fires in the reaction overlay instead of individual floaters. The trigger condition is intentionally compound:

```text
count(emoji) >= FIREWORKS_MIN_COUNT  &&  count(emoji) / total_in_flight >= FIREWORKS_MIN_PERCENT
```

The absolute count guard (`MIN_COUNT = 5`) prevents bursts from firing with tiny audiences. The percentage guard (`MIN_PERCENT = 0.4`) prevents bursts from firing when the audience is sending many different emojis, since it requires this emoji to be dominant, not merely frequent. A Fireworks cooldown (`FIREWORKS_COOLDOWN_MS = 8000`) prevents back to back bursts, and only one burst can play at a time (`fireworksActive` flag).

Fireworks (and reaction overlay size) are no longer controlled from the popup. They're set from the account Settings page on the web app and delivered to the extension as a `{settings, tuning}` config over the reactions channel: the service worker broadcasts `SET_REMOTE_CONFIG` to connected Slides tabs on every change, and a content script that starts up after a connection already exists asks for the current config via `GET_REMOTE_CONFIG`. Changes take effect the next time the extension connects to a talk, no extension update needed.

In flight tracking works through `spawnEmoji()`, which increments a per-emoji counter (`inFlight["❤️"]++`) when an element is created, and decrements it in the `animationend` listener when the element is removed. The 2.5s animation duration acts as a natural sliding window, so `total_in_flight` reflects reactions from the last 2.5 seconds or so, giving a real time proxy for current audience engagement.

The trigger logic lives in `lib/fireworks.js` as a pure function (`checkFireworksTrigger(inFlight, emoji, opts)`), which makes it easy to unit test with Jest without a browser environment. The file uses the same dual export pattern as the adapter modules: `module.exports` for Jest, `window.SpeechwaveFireworks` for the browser.

The trigger thresholds (`FIREWORKS_MIN_COUNT`, `FIREWORKS_MIN_PERCENT`, `FIREWORKS_COOLDOWN_MS`) are named constants at the top of `content/content.js` and can be tuned without touching any other code.

`spawnFireworks()` creates `FIREWORKS_BURST_COUNT` (16) `<span>` elements at the center of the reaction overlay, each animated outward at a unique angle using the Web Animations API. The Web Animations API is used instead of CSS `@keyframes` because each element needs a unique computed `translate(tx, ty)` target. A safety timeout resets `fireworksActive` after 2 seconds in case `finish` events fail to fire, for example when the reaction overlay is re-parented during a fullscreen transition.

To test fireworks in production, run `bin/dev_mode_on` to reveal the Test Fireworks button in the popup (controlled by `DEV_MODE` in `popup/popup.js`). It sends `TEST_FIREWORKS` to the service worker, which broadcasts it to all Slides tabs, and the content script picks a random emoji and fires a burst. Run `bin/dev_mode_off` before committing.

Note: slide number tracking requires the slideshow to be running. The popup shows "Slide --" in the editor view because the slide indicator element only appears in the presentation iframe that Google Slides loads once the slideshow starts.

### Reaction overlay in fullscreen

When the speaker enters fullscreen mode in Google Slides, the browser creates a new stacking context for the fullscreen element, and any `position: fixed` elements on `<body>` become invisible. The extension handles this by re-parenting the reaction overlay `<div>` into the fullscreen element when a `fullscreenchange` event fires:

```javascript
document.addEventListener("fullscreenchange", () => {
  const overlay = document.getElementById("speechwave-reaction-overlay");
  if (document.fullscreenElement) {
    document.fullscreenElement.appendChild(overlay); // move into fullscreen
  } else {
    document.body.appendChild(overlay);              // move back
  }
});
```

### Slide tracking

Different presentation tools expose the current slide number differently, so the extension uses an adapter registry (`adapters/index.js`) that picks the right adapter based on the current page URL:

```javascript
function getAdapter(url) {
  try {
    const { matches } = chrome.runtime.getManifest().content_scripts[0];
    const isContentScriptUrl = matches.some((pattern) => url.startsWith(pattern.replace(/\*$/, "")));
    return isContentScriptUrl ? GOOGLE_SLIDES_ADAPTER : { getSlide: () => 0 };
  } catch {
    return { getSlide: () => 0 }; // e.g. extension context invalidated
  }
}
```

The Google Slides adapter (`adapters/google_slides.js`) reads the slide number from the DOM:

```javascript
function getSlide() {
  const el = document.querySelector('.punch-viewer-svgpage-a11yelement[aria-label*="Slide"]');
  if (!el) return 0;
  const match = el.getAttribute("aria-label").match(/^Slide (\d+)/);
  return match ? parseInt(match[1], 10) : 0;
}
```

This is brittle by nature since Google could change the DOM, but it's the only option without a first-party API. The fixture based Jest tests in `tests/` snapshot the relevant DOM so regressions get caught before they ship. If Google changes the DOM, update `tests/fixtures/google_slides_dom.html` and the selector in `adapters/google_slides.js`.

The content script polls the adapter every 500ms via `setInterval`. When the slide number changes — including a change back to `0`, e.g. leaving the slideshow — it sends a `SLIDE_CHANGED` message to the service worker, which pushes `slide_changed` to the server channel and notifies the popup. Slide `0` is the sentinel for "unknown," not a value that's filtered out of the broadcast. The server records reactions sent while the slide is unknown as General reactions. The popup displays the current slide number in real time ("Slide 3" or "Slide --" for unknown), which serves as an immediate sanity check that the adapter is reading the DOM correctly.

### Troubleshooting

**No emojis appearing on Google Slides.** After installing, updating, or reloading the extension, refresh any Google Slides tabs that were already open. Chrome doesn't reinject content scripts into existing tabs. The popup shows a reload message when you connect, start a session, or open it while connected with one of these tabs open.

**Duplicate emojis in the reaction overlay.** If each reaction shows up more than once, a stale content script from a previous extension version is likely still running. Reload the Google Slides tab to get a fresh content script.

**"Invalid API key" after regenerating.** After regenerating your API key in Account Settings, click "Change API key" in the popup, paste the new key, and save. The extension suppresses spurious errors from the old key's auto reconnect attempt.

## Stack

- Chrome Manifest V3 extension, plain JavaScript with no build step
- Phoenix Channels client (`lib/phoenix.js`, vendored) for the WebSocket connection to the Speechwave server
- Jest and jest-environment-jsdom for tests, with Chrome APIs mocked in `tests/setup/chrome-mock.js`
- mise for running the test task

### Project structure

| Path | What it does |
|------|--------------|
| `manifest.json` | Manifest V3 config, permissions, content/service worker registration |
| `background/background.js` | Service worker: Phoenix Socket, channel, message routing, auto-reconnect |
| `popup/popup.html` | API key setup, Talk slug input, connection/session status |
| `popup/popup.js` | Popup logic: save key, send messages to service worker, show status |
| `content/content.js` | Reaction overlay, emoji/fireworks rendering, slide polling, message listener |
| `lib/phoenix.js` | Phoenix JS client (loaded by service worker via `importScripts`) |
| `lib/fireworks.js` | Pure trigger logic: `checkFireworksTrigger(inFlight, emoji, opts)` |
| `adapters/index.js` | Adapter registry (returns adapter for current URL) |
| `adapters/google_slides.js` | Reads current slide number from Google Slides DOM |
| `icons/` | Extension icons (16, 48, 128px PNG + SVG source) |
| `bin/dev_mode_on` | Enable dev mode: `DEV_MODE=true` + localhost host permission |
| `bin/dev_mode_off` | Disable dev mode: `DEV_MODE=false` + remove localhost host permission |
| `bin/create_submission_zip.sh` | Build a Chrome Web Store submission zip from the current source |
| `tests/` | Jest tests for popup, content, background, fireworks, adapters, e2e support helpers |
| `tests/setup/` | Chrome API mocks for test environment |
| `tests/fixtures/` | DOM snapshots for adapter tests |

## Setup

1. Open `chrome://extensions` in Chrome
2. Enable Developer mode (top right toggle)
3. Click Load unpacked and select this repo's root directory
4. The Speechwave icon appears in the toolbar

Then connect to a talk:

1. Click the Speechwave extension icon (works from any tab)
2. Enter your API key on first use (find it in Account Settings)
3. Enter the talk slug, for example `elixir-for-rubyists`
4. Click Connect. The dot turns green when connected
5. Open a Google Slides presentation to see the reaction overlay

The extension auto-reconnects on service worker restart if a Talk slug and API key were previously saved.

## Tasks

### Reload after changes

After editing code, go to `chrome://extensions`, find Speechwave, and click the refresh icon on the card. Then reload any open Google Slides tabs. Chrome doesn't reinject content scripts into tabs when an extension is reloaded.

### Toggle dev mode

The extension has two `DEV_MODE` flags in separate files. Use the helper scripts to toggle both at once. Never commit with `DEV_MODE = true`.

```bash
bin/dev_mode_on    # DEV_MODE=true in both JS files + adds localhost:4000 to host_permissions
bin/dev_mode_off   # DEV_MODE=false in both JS files + removes localhost from host_permissions
```

| File | Controls | `true` | `false` |
|------|----------|--------|---------|
| `background/background.js` | WebSocket host | `ws://localhost:4000` | `wss://speechwave.live` |
| `popup/popup.js` | Test Fireworks button | Shown in popup | Hidden |

Run `bin/dev_mode_on` for local server testing or to reveal the Test Fireworks button, then run `bin/dev_mode_off` before committing. After running either script, reload the extension in `chrome://extensions` and reload any open Google Slides tabs.

### Debug

To debug the service worker, go to `chrome://extensions`, find Speechwave, and click the "service worker" link under "Inspect views." Console messages are prefixed with `[Speechwave SW]`.

To debug the content script, open DevTools on a Google Slides tab (F12) and check the Console.

### Run tests

The tests need Node 20.19 or later in the 20 series, 22.12 or later in the 22 series, or Node 24 and up. `package.json` overrides `parse5` to a patched version that older Node releases can't load.

It also overrides `glob` and `minimatch`, to clear advisories in packages Jest depends on. When you upgrade Jest, try removing all three overrides and keep only the ones `npm audit` still needs.

```bash
npm install
mise run test
```

`mise run test` runs the Jest suite (`npm test`), covering popup UI state, content script reaction overlay/emoji rendering, service worker message routing, and adapter/fireworks logic.

### End-to-end tests

`npm run test:e2e` runs a Playwright suite that loads the real extension
against a live local speechwave dev server. See `docs/manual_tests.md`.

### Build a Chrome Web Store submission zip

```bash
bin/create_submission_zip.sh
```

Produces `docs/chrome_submissions/v<version>/speechwave-v<version>.zip`
(version read from `manifest.json`), containing only the files Chrome
actually loads at runtime: no tests, docs, or dev tooling. It fails loudly
if `manifest.json` references a file the script doesn't know to include, so
a new content script or icon added to the manifest can't silently ship
broken. The output zip is gitignored; upload it directly to the Chrome Web
Store Developer Dashboard.

## License

MIT. See [LICENSE](LICENSE).
