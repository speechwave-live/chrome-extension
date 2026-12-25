const { test, expect } = require("./support/extension-fixtures");
const { fetchApiKey } = require("./support/speechwave");
const { connectViaPopup } = require("./support/popup");
const { openFixturePage, reactionOverlay } = require("./support/fixture");
const { seedTalkForSuite } = require("./support/seed");

const seeded = seedTalkForSuite();

test("a real Participant's Reaction reaches the fixture page's overlay via a live channel broadcast", async ({
  context,
  extensionId,
}) => {
  const apiKey = fetchApiKey(seeded.email);
  await connectViaPopup(context, extensionId, apiKey, seeded.talkSlug);

  const fixturePage = await openFixturePage(context);

  const participantPage = await context.newPage();
  await participantPage.goto(`http://localhost:4000/t/${seeded.talkSlug}`);
  await expect(participantPage.locator("#emoji-buttons")).toBeVisible();

  await participantPage.locator('[phx-value-emoji="❤️"]').click();

  await expect(
    reactionOverlay(fixturePage).locator(".floating-emoji", { hasText: "❤️" })
  ).toBeVisible();
});
