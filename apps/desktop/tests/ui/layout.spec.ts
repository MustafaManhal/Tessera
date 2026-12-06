import { expect, type Page, test } from "@playwright/test";
import { openTerminal } from "./terminal-helpers";

// The modern layout (the default): the activity bar picks the sidebar's view, the details sidebar on the right shows
// what the focused pane works on, and Settings → Appearance switches to the classic layout and back. Both choices
// survive a reload.

const activity = (page: Page, view: string) => page.locator(`[data-activity="${view}"]`);
const sidebar = (page: Page) => page.locator("#sidebar");

test("the activity bar switches the sidebar between projects, changed files and files, and hides it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openTerminal(page, "demo&renderer=dom");
  await expect(page.locator("[data-activity-bar]")).toBeVisible();
  await expect(activity(page, "projects")).toHaveAttribute("aria-pressed", "true");
  await expect(sidebar(page)).toHaveAttribute("data-sidebar-view", "projects");

  await activity(page, "changes").click();
  await expect(sidebar(page)).toHaveAttribute("data-sidebar-view", "changes");
  await expect(sidebar(page).locator('[data-changed-file="src/main.ts"]')).toBeVisible();
  // The details sidebar does not list the same files again.
  await expect(page.locator("[data-details-panel] [data-changed-file]")).toHaveCount(0);

  await activity(page, "files").click();
  await expect(sidebar(page).locator('[data-file-entry="README.md"]')).toBeVisible();

  // The view that is showing hides the sidebar; clicking it again brings it back.
  await activity(page, "files").click();
  await expect(sidebar(page)).toHaveCount(0);
  await expect(activity(page, "files")).toHaveAttribute("aria-pressed", "false");
  await activity(page, "projects").click();
  await expect(sidebar(page)).toHaveAttribute("data-sidebar-view", "projects");

  // The top and bottom bars are quieter: no split, clear or panel buttons.
  await expect(page.locator("header").getByRole("button", { name: "Clear terminal" })).toHaveCount(0);
  await expect(page.locator("footer").getByRole("button", { name: "Split right" })).toHaveCount(0);
  await expect(page.locator("header [data-panel-toggle]")).toHaveCount(0);
});

test("the details sidebar shows the focused task, hides with its button and stays hidden after a reload", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openTerminal(page, "demo&renderer=dom");
  const details = page.locator("[data-details-panel]");
  await expect(details).toBeVisible();
  await page.locator("[data-task]", { hasText: "Main checkout" }).first().click();
  await expect(details.locator("[data-details-task]")).toHaveText("Main checkout");
  await expect(details.locator("[data-ide-button]")).toBeVisible();
  await expect(page.locator('footer [data-segment="branch"]')).toHaveText("main");

  await expect(page.locator("[data-details-toggle]")).toHaveAttribute("aria-pressed", "true");
  await page.locator("[data-details-toggle]").click();
  await expect(details).toHaveCount(0);
  await page.reload();
  await expect(page.locator("[data-activity-bar]")).toBeVisible();
  await expect(details).toHaveCount(0);
  await page.locator("[data-details-toggle]").click();
  await expect(details).toBeVisible();
});

test("in a smaller window the details sidebar starts closed and opens on request", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openTerminal(page, "demo&renderer=dom");
  await expect(page.locator("[data-details-panel]")).toHaveCount(0);
  await expect(page.locator("[data-details-toggle]")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Control+Alt+B");
  await expect(page.locator("[data-details-panel]")).toBeVisible();
});

test("Settings → Appearance switches to the classic layout and back, and the choice is kept", async ({ page }) => {
  await openTerminal(page, "demo&renderer=dom");
  await page.keyboard.press("Control+,");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "Appearance", exact: true }).click();
  const classic = dialog.locator('[data-layout-option="classic"]');
  await expect(dialog.locator('[data-layout-option="modern"]')).toHaveAttribute("aria-checked", "true");
  await classic.click();
  await expect(classic).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("[data-activity-bar]")).toHaveCount(0);
  await expect(page.locator('#sidebar [data-sidebar-footer="app.settings"]')).toBeVisible();

  await page.reload();
  await expect(page.locator('#sidebar [data-sidebar-footer="app.settings"]')).toBeVisible();
  await expect(page.locator("[data-activity-bar]")).toHaveCount(0);

  await page.keyboard.press("Control+,");
  await dialog.getByRole("button", { name: "Appearance", exact: true }).click();
  await dialog.locator('[data-layout-option="modern"]').click();
  await expect(page.locator("[data-activity-bar]")).toBeVisible();
});

test("the help button lists keyboard shortcuts, what's new and About", async ({ page }) => {
  await openTerminal(page);
  await activity(page, "help").click();
  const menu = page.locator("[data-help-menu]");
  await expect(menu.getByRole("menuitem")).toContainText(["Keyboard shortcuts", "What's new", "About Tessera"]);
  await menu.getByRole("menuitem", { name: "Keyboard shortcuts" }).click();
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
});
