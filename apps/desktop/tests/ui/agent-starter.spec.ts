import { expect, type Page, test } from "@playwright/test";
import { fakeLog, openTerminal } from "./terminal-helpers";

// The title bar's agent menu types the picked agent's command into the open task's terminal.

const tree = (page: Page) => page.getByRole("tree", { name: "Projects and tasks" });
const task = (page: Page, name: string) => tree(page).getByRole("treeitem", { name: new RegExp(`^${name},`) });

/** Whether the keyboard is in a terminal (xterm's input), not on the agent menu's button. */
const focusInTerminal = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    return !!active?.closest(".xterm") && !active.closest("[data-agent-starter]");
  });

/** Everything typed into the fake shell, as text. */
async function typed(page: Page): Promise<string> {
  const log = await fakeLog(page);
  return log.writes.map((write) => String.fromCharCode(...write.bytes)).join("");
}

test("picking an installed agent starts it in the task's terminal", async ({ page }) => {
  // The native app answers at once: the menu closes after the agent is typed, so its focus return must not win.
  await openTerminal(page, "demo&renderer=dom&agentsFast");
  await task(page, "Dark mode").click();
  const tabs = await page.evaluate(() => window.__tesseraStore?.getState().layout.tabs.length ?? 0);
  await page.locator("[data-agent-starter]").click();
  const menu = page.locator("[data-agent-starter-menu]");
  await expect(menu).toBeVisible();
  const claude = menu.locator("[data-agent-starter-item='claude']");
  await expect(claude).toBeVisible();
  await expect(menu.locator("[data-agent-starter-item]")).not.toHaveCount(0);
  await claude.click();
  await expect.poll(() => typed(page)).toMatch(/(^|\r)claude( [^\r]*)?\r/);
  // The task's own terminal took it: no new tab.
  expect(await page.evaluate(() => window.__tesseraStore?.getState().layout.tabs.length ?? 0)).toBe(tabs);
  // The keyboard is in the agent's terminal: Enter goes to the agent and does not open the menu again.
  await expect(menu).toBeHidden();
  await expect.poll(() => focusInTerminal(page)).toBe(true);
  const before = (await typed(page)).length;
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await typed(page)).slice(before)).toContain("\r");
  await expect(menu).toBeHidden();
});

test("a terminal that is running something gets a new terminal for the agent", async ({ page }) => {
  await openTerminal(page, "demo&renderer=dom");
  await task(page, "Dark mode").click();
  const before = await page.evaluate(() => window.__tesseraStore?.getState().layout.tabs.length ?? 0);
  // Mark the focused pane busy, as shell integration does while a command runs.
  await page.evaluate(() => {
    const store = window.__tesseraStore;
    if (!store) throw new Error("no store");
    const layout = store.getState().layout;
    const tab = layout.tabs.find((candidate: { id: string }) => candidate.id === layout.activeTab);
    if (!tab) throw new Error("no tab");
    store.dispatch({
      type: "layout/apply",
      payload: { type: "pane/setProcess", paneId: tab.focusedPane, process: "vim" },
    } as never);
  });
  await page.locator("[data-agent-starter]").click();
  await page.locator("[data-agent-starter-menu] [data-agent-starter-item='claude']").click();
  await expect
    .poll(() => page.evaluate(() => window.__tesseraStore?.getState().layout.tabs.length ?? 0))
    .toBe(before + 1);
  await expect.poll(() => typed(page)).toMatch(/(^|\r)claude( [^\r]*)?\r/);
  await expect.poll(() => focusInTerminal(page)).toBe(true);
});

test("the menu's switch starts agents without permission prompts until it is turned off again", async ({ page }) => {
  await openTerminal(page, "demo&renderer=dom");
  await task(page, "Dark mode").click();
  const trigger = page.locator("[data-agent-starter]");
  await expect(trigger).toHaveAttribute("data-skip-permissions", "off");
  await trigger.click();
  const menu = page.locator("[data-agent-starter-menu]");
  const skip = menu.locator("[data-agent-starter-skip]");
  await expect(skip).toHaveAttribute("aria-checked", "false");
  await expect(menu.locator("[data-agent-starter-skips]")).toHaveCount(0);
  // Turning it on keeps the menu open and marks every agent that can skip.
  await skip.click();
  await expect(skip).toHaveAttribute("aria-checked", "true");
  await expect(menu.locator("[data-agent-starter-item='claude'] [data-agent-starter-skips]")).toBeVisible();
  await menu.locator("[data-agent-starter-item='claude']").click();
  await expect.poll(() => typed(page)).toMatch(/(^|\r)claude [^\r]*--dangerously-skip-permissions[^\r]*\r/);
  await expect(trigger).toHaveAttribute("data-skip-permissions", "on");

  // Remembered after a reload; a second click turns it off and the next agent asks again.
  await page.reload();
  await expect(page.locator("[data-agent-starter]")).toHaveAttribute("data-skip-permissions", "on");
  await page.locator("[data-agent-starter]").click();
  await page.locator("[data-agent-starter-skip]").click();
  await expect(page.locator("[data-agent-starter-skip]")).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-agent-starter]")).toHaveAttribute("data-skip-permissions", "off");
});
