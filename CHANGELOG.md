# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.2] - 2026-12-22

### Added

- The popup now tells you when your version of the extension is too old to
  connect, and asks you to update it.

### Changed

- When your account has too many Speechwave connections open, the popup now
  says so and asks you to close one. It used to say "Talk is at capacity".

### Fixed

- Reactions silently never appeared in a Google Slides tab that was already
  open when the extension was installed or updated. The popup now asks you to
  reload the tab when you connect, start a session, or open the popup while
  already connected.
- The popup said your API key was regenerated whenever Speechwave ended the
  connection, even when the account had been deleted. The message is now
  accurate in both cases.
- The popup showed "Session active" instead of the session's label, such as
  "Session 3", after you closed and reopened it during a session.
- The popup kept showing "Connected" when Speechwave ended the connection, if
  you had disconnected or switched talks earlier.

## [1.0.1] - 2026-08-22

### Added

- The reaction overlay now properly anchors to the slide when presenting
  directly from the Google Slides editor (no "Present" click needed).
  Previously it fell back to sizing off the raw browser viewport.

### Changed

- Reaction overlay size and the Fireworks toggle moved from the extension popup to
  the Speechwave account Settings page. Changes take effect the next time
  you connect to a talk, no extension update needed.

### Fixed

- Reaction overlay position and scale no longer drift from the actual slide bounds
  in windowed or fullscreen presentation mode.
- Individual floating reactions could get stuck on screen permanently if
  their fade-out animation was interrupted (e.g. during a fullscreen
  transition). A fallback timer now guarantees they're always cleaned up.

## [1.0.0] - 2026-07-02

Initial Chrome Web Store release.

### Added

- Live reaction overlay on Google Slides during presentations.
- Per-slide reaction tracking, with session analytics on the Speechwave
  dashboard.
- Fireworks when the audience converges on one emoji.
- Auto-reconnect if Chrome suspends the extension's service worker.
- API key authentication tied to the speaker's Speechwave account.
