# Chrome Web Store Developer Dashboard fields: v1.0.2

Copy-paste source for the Developer Dashboard's Privacy practices tab and
permission justification fields. Identical to `../v1.0.1/submission-fields.md`
except for the `storage` and `tabs` justifications. The permissions in
`manifest.json` haven't changed.

## Single purpose description

Display live audience emoji reactions as a floating overlay on Google Slides
presentations.

## Permission justifications

### `storage`

Storage is used to persist the user's API key (chrome.storage.sync), talk
slug (chrome.storage.local), active session ID and label (chrome.storage.local), and
a cached copy of the speaker's reaction overlay and Fireworks settings
(chrome.storage.local) so the extension can restore its last known
configuration if the service worker restarts before reconnecting. This
allows the extension to reconnect automatically and restore state across
browser sessions and devices.

<!-- Changed from v1.0.1: the session label is now saved next to the session ID,
so the popup can show it again when it's reopened. Also uses the glossary's
terms. -->

### `tabs`

The tabs permission is used to query for open Google Slides presentation
tabs and forward emoji reaction and remote configuration messages from the
service worker to the content script running in those tabs. It is also used to
check whether an open Google Slides tab needs to be reloaded before it can show
reactions. No tab data is collected or transmitted externally.

<!-- Changed from v1.0.1: the popup now asks for a reload when an open Slides tab
has no content script. See checkSlidesTabs in background/background.js. -->

### Host permission: `https://speechwave.live/*`

The extension connects to speechwave.live to establish a WebSocket channel
(via the Phoenix framework) for receiving live emoji reactions from the
audience in real time.

## Remote code

[x] No, I am not using Remote code

[ ] Yes, I am using Remote code

## Data usage

The content of this form will be displayed publicly on the item detail page. By
publishing your item, you are certifying that these disclosures reflect the
most up-to-date content of your privacy policy.

### What user data do you plan to collect from users now or in the future? (See FAQ for more information)

[ ] Personally identifiable information
For example: name, address, email address, age, or identification number

[ ] Health information
For example: heart rate data, medical history, symptoms, diagnoses, or procedures

[ ] Financial and payment information
For example: transactions, credit card numbers, credit ratings, financial statements, or payment history

[x] Authentication information
For example: passwords, credentials, security question, or personal identification number (PIN)

[ ] Personal communications
For example: emails, texts, or chat messages

[ ] Location
For example: region, IP address, GPS coordinates, or information about things near the user's device

[ ] Web history
The list of web pages a user has visited, as well as associated data such as page title and time of visit

[x] User activity
For example: network monitoring, clicks, mouse position, scroll, or keystroke logging

[ ] Website content
For example: text, images, sounds, videos, or hyperlinks

I certify that the following disclosures are true:

[x] I do not sell or transfer user data to third parties, outside of the approved use cases

[x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose

[x] I do not use or transfer user data to determine creditworthiness or for lending purposes
You must certify all three disclosures to comply with our Developer Program Policies

### Privacy policy

An extension must have a privacy policy if it collects user data. Learn more

Privacy policy URL: https://speechwave.live/privacy
