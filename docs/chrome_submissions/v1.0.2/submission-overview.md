# Chrome Web Store submission: v1.0.2

## Why we're resubmitting

Version 1.0.1 went live 2026-08-23. This version fixes several cases where the
popup showed the wrong thing or nothing at all, and moves the extension to API
version 2. See [CHANGELOG.md](../../../CHANGELOG.md) for the full list.

## Pre-submission checklist

- [x] `manifest.json` version bumped to 1.0.2
- [x] `manifest.json` description changed to "per-slide session analytics"
      (131 of 132 characters). This is the Dashboard's "Summary".
- [x] `docs/web-store-listing.md` aligned with the server glossary and
      snapshotted in this folder
- [x] Permissions unchanged since 1.0.1
- [x] Production server accepts API version 2, checked 2026-12-22 with a join
      to a talk that doesn't exist
- [x] Privacy policy at speechwave.live/privacy discloses the extension's data
      handling
- [x] Jest suite green (133/133), Playwright e2e suite green (11/11)
- [x] `npm audit --omit=dev` clean. Four advisories remain in dev dependencies
      (`parse5`, through `jest-environment-jsdom` 29). The fix is a breaking
      Jest upgrade, and none of it ships in the extension.
- [x] Submission zip built with `bin/create_submission_zip.sh`
- [x] Manual test against a real talk, updating from 1.0.1: connect, start a
      session, custom reaction overlay size, Fireworks, and windowed,
      fullscreen and edit view
- [x] Manual test: a Slides tab that was already open asks for a reload
- [x] Manual test: connect, disconnect, reconnect, then regenerate the API key
      with the popup open. The popup says Speechwave ended the connection.
- [x] New popup, participant page and session analytics screenshots made. The
      last two in the Dashboard still showed the old dark design.
- [x] Those three screenshots uploaded to the Dashboard in place of the old ones
- [x] Detailed description pasted into the Dashboard from
      `web-store-listing.md`
- [x] `storage` and `tabs` justifications updated from `submission-fields.md`
- [x] Submitted via the Chrome Web Store Developer Dashboard, 2026-12-23.
      Approved 2026-12-24, live on the store.

## After approval

- [x] Tag `v1.0.2`
- [x] Update the docs site (speechwave-live/docs#1)
- [ ] Keep API version 1 on the server while 1.0.1 installs are still in use

## Files in this folder

- `web-store-listing.md`: snapshot of the listing copy for this version
- `submission-fields.md`: permission justifications, single-purpose
  description, and other Developer Dashboard form fields
- `release-notes.md`: the "what's new" text for this version
- `screenshot-popup-mockup.png`, `screenshot-participant-page.png` and
  `screenshot-session-analytics.png`: Dashboard screenshots (1280x800, no
  alpha), made from local demo data
- `speechwave-v1.0.2.zip`: the package to upload (gitignored)
