const { test, expect } = require("./support/extension-fixtures");
const { FIXTURE_PORT } = require("./support/constants");
const { fetchApiKey } = require("./support/speechwave");
const { connectViaPopup } = require("./support/popup");
const { openFixturePage } = require("./support/fixture");
const { seedTalkForSuite } = require("./support/seed");

const seeded = seedTalkForSuite();

// Playwright can only load the extension when the browser launches, so to open
// a tab "before the extension was installed" we switch the extension off, open
// the tab, and switch it back on. Chrome doesn't inject content scripts into
// the open tab when the extension comes back, just like after an install.
async function openTabWhileExtensionIsOff(context, extensionId) {
  const extensionsPage = await context.newPage();
  await extensionsPage.goto("chrome://extensions");
  const setEnabled = (enabled) =>
    extensionsPage.evaluate(
      ([id, value]) => chrome.management.setEnabled(id, value),
      [extensionId, enabled]
    );

  // Chrome won't turn an unpacked extension back on without developer mode.
  await extensionsPage.evaluate(() =>
    chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })
  );

  await setEnabled(false);
  const slidesTab = await context.newPage();
  await slidesTab.goto(`http://localhost:${FIXTURE_PORT}/`);
  await setEnabled(true);
  await extensionsPage.close();

  // The premise of the test: this tab has no content script.
  await expect(slidesTab.locator("#speechwave-reaction-overlay")).toHaveCount(0);
  return slidesTab;
}

test("a Slides tab opened before the extension loaded gets a reload message until it is reloaded", async ({
  context,
  extensionId,
}) => {
  const apiKey = fetchApiKey(seeded.email);
  const slidesTab = await openTabWhileExtensionIsOff(context, extensionId);

  const popup = await connectViaPopup(context, extensionId, apiKey, seeded.talkSlug);
  const notice = popup.locator("#reload-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText("Reload your Google Slides tab so reactions can appear.");

  // Reopening the popup while still connected asks again.
  await popup.reload();
  await expect(popup.locator("#dot")).toHaveClass(/connected/);
  await expect(notice).toBeVisible();

  await slidesTab.reload();
  await expect(slidesTab.locator("#speechwave-reaction-overlay")).toBeVisible();

  await popup.locator("#connect-btn").click();
  await expect(popup.locator("#dot")).not.toHaveClass(/connected/);
  await popup.locator("#connect-btn").click();
  await expect(popup.locator("#dot")).toHaveClass(/connected/);
  await expect(notice).toBeHidden();
});

test("a Slides tab opened after the extension loaded gets no reload message", async ({
  context,
  extensionId,
}) => {
  const apiKey = fetchApiKey(seeded.email);
  await openFixturePage(context);

  const popup = await connectViaPopup(context, extensionId, apiKey, seeded.talkSlug);

  // Ask the background directly, so the hidden notice below isn't just a
  // check that hasn't finished yet.
  const result = await popup.evaluate(() => chrome.runtime.sendMessage({ type: "CHECK_SLIDES_TABS" }));
  expect(result).toEqual({ reloadNeeded: false });
  await expect(popup.locator("#reload-notice")).toBeHidden();
});
