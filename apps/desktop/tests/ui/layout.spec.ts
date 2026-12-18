import { mkdir } from "node:fs/promises";
import { join } from "node:path";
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

test("the board fills the area beside the activity bar and another activity view closes it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openTerminal(page, "demo&renderer=dom&features=board");
  await activity(page, "board").click();
  const board = page.locator("[data-board-view]");
  await expect(board).toBeVisible();
  await expect(activity(page, "board")).toHaveAttribute("aria-pressed", "true");
  // Nothing hides it: it starts after the activity bar and below the top bar, and all five columns show.
  const bar = await page.locator("[data-activity-bar]").boundingBox();
  const box = await board.boundingBox();
  if (!bar || !box) throw new Error("no layout boxes");
  expect(box.x).toBeGreaterThanOrEqual(bar.x + bar.width - 1);
  expect(box.y).toBeGreaterThanOrEqual(bar.y - 1);
  const columns = board.locator("[data-board-columns] > *");
  await expect(columns).toHaveCount(5);
  for (const column of await columns.all()) await expect(column).toBeInViewport({ ratio: 1 });

  // Changed files replaces the board.
  await activity(page, "changes").click();
  await expect(board).toHaveCount(0);
  await expect(sidebar(page)).toHaveAttribute("data-sidebar-view", "changes");
  await expect(activity(page, "board")).toHaveAttribute("aria-pressed", "false");
  await expect(activity(page, "changes")).toHaveAttribute("aria-pressed", "true");
});

test("notifications open as a sidebar view, like the other activity views", async ({ page }) => {
  await openTerminal(page, "demo&renderer=dom");
  await activity(page, "inbox").click();
  await expect(sidebar(page)).toHaveAttribute("data-sidebar-view", "inbox");
  await expect(sidebar(page).locator("[data-inbox-panel]")).toBeVisible();
  await expect(sidebar(page).getByRole("heading", { name: "Notifications" })).toBeVisible();
  // No popover: the panel is the sidebar's only view.
  await expect(page.locator("[data-inbox-panel]")).toHaveCount(1);
  await expect(activity(page, "inbox")).toHaveAttribute("aria-pressed", "true");
  await activity(page, "projects").click();
  await expect(page.locator("[data-inbox-panel]")).toHaveCount(0);
  await expect(sidebar(page)).toHaveAttribute("data-sidebar-view", "projects");
});

test("New terminal tab here opens a tab in the same folder from the tab menu", async ({ page }) => {
  await openTerminal(page, "demo&renderer=dom");
  const tabs = page.getByRole("tab");
  const before = await tabs.count();
  await tabs.first().click({ button: "right" });
  await page.locator("[data-tab-new-here]").click();
  await expect(tabs).toHaveCount(before + 1);
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
});

test("History lists the commits of the focused folder, and opens one", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openTerminal(page, "demo&renderer=dom");
  await activity(page, "history").click();
  await expect(sidebar(page)).toHaveAttribute("data-sidebar-view", "history");
  const list = sidebar(page).locator("[data-history-list]");
  await expect(list.locator("[data-history-commit]").first()).toBeVisible();
  await expect(sidebar(page).locator("[data-history-branch]")).toHaveText("main");
  await expect(sidebar(page).locator("[data-history-web]")).toContainText("example/tessera");
  await expect(list.locator('[data-history-ref="main"]')).toBeVisible();
  // A commit opens in place with its files.
  await list.locator("[data-history-commit] > button").first().click();
  const detail = sidebar(page).locator("[data-history-detail]");
  await expect(detail).toContainText("HistoryView.tsx");
  await expect(detail.getByRole("button", { name: "Open on the web" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("history.png") });
});

test("the History shortcut opens the History view", async ({ page }) => {
  await openTerminal(page, "demo&renderer=dom");
  await page.keyboard.press("Control+Alt+Shift+3");
  await expect(sidebar(page)).toHaveAttribute("data-sidebar-view", "history");
  if (process.env.TESSERA_SHOTS_DIR) {
    await mkdir(process.env.TESSERA_SHOTS_DIR, { recursive: true });
    await page.screenshot({
      path: join(process.env.TESSERA_SHOTS_DIR, "m14.19-history-shortcut.png"),
      animations: "disabled",
    });
  }
  await page.keyboard.press("Control+Alt+Shift+3");
  await expect(sidebar(page)).toHaveAttribute("data-sidebar-view", "history");
});

test("the details sidebar summarizes git and its doors open the views on the left", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openTerminal(page, "demo&renderer=dom");
  const details = page.locator("[data-details-panel]");
  await expect(details.locator("[data-details-git]")).toBeVisible();
  await expect(details.locator("[data-details-changes]")).toContainText("Changed files: 1");
  await details.locator("[data-details-last-commit]").click();
  await expect(sidebar(page)).toHaveAttribute("data-sidebar-view", "history");
  await details.locator("[data-details-changes]").click();
  await expect(sidebar(page)).toHaveAttribute("data-sidebar-view", "changes");
});

test("the board and the prompt library are off until turned on in Settings, without a restart", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openTerminal(page, "demo&renderer=dom");
  await expect(activity(page, "board")).toHaveCount(0);
  await expect(activity(page, "prompts")).toHaveCount(0);
  // Their shortcuts do nothing while off.
  await page.keyboard.press("Control+Alt+Shift+F8");
  await expect(page.locator("[data-board-view]")).toHaveCount(0);

  await page.keyboard.press("Control+,");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "Appearance", exact: true }).click();
  // Instant task start is on from the start.
  await expect(dialog.locator('[data-setting="feature.instantTasks"]').getByRole("switch")).toBeChecked();
  await dialog.locator('[data-setting="feature.board"]').getByRole("switch").click();
  await dialog.locator('[data-setting="feature.prompts"]').getByRole("switch").click();
  await page.keyboard.press("Escape");
  await expect(activity(page, "board")).toBeVisible();
  await expect(activity(page, "prompts")).toBeVisible();
  await activity(page, "board").click();
  await expect(page.locator("[data-board-view]")).toBeVisible();

  // The choice is kept.
  await page.reload();
  await expect(activity(page, "board")).toBeVisible();
});
