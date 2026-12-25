const { expect } = require("@playwright/test");
const { FIXTURE_PORT } = require("./constants");

function reactionOverlay(page) {
  return page.locator("#speechwave-reaction-overlay");
}

async function openFixturePage(context) {
  const fixturePage = await context.newPage();
  await fixturePage.goto(`http://localhost:${FIXTURE_PORT}/`);
  await expect(reactionOverlay(fixturePage)).toBeVisible();
  return fixturePage;
}

async function openWindowedFixturePage(context) {
  const fixturePage = await context.newPage();
  await fixturePage.goto(`http://localhost:${FIXTURE_PORT}/windowed-slide.html`);
  await expect(reactionOverlay(fixturePage)).toBeVisible();
  return fixturePage;
}

async function openEditViewFixturePage(context) {
  const fixturePage = await context.newPage();
  await fixturePage.goto(`http://localhost:${FIXTURE_PORT}/edit-view.html`);
  await expect(reactionOverlay(fixturePage)).toBeVisible();
  return fixturePage;
}

async function openEditViewCanvasFixturePage(context) {
  const fixturePage = await context.newPage();
  await fixturePage.goto(`http://localhost:${FIXTURE_PORT}/editview-canvas.html`);
  await expect(reactionOverlay(fixturePage)).toBeVisible();
  return fixturePage;
}

module.exports = {
  reactionOverlay,
  openFixturePage,
  openWindowedFixturePage,
  openEditViewFixturePage,
  openEditViewCanvasFixturePage,
};
