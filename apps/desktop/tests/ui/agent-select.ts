// The New task dialog's agent drop-down: opens the menu (it renders in a portal, outside the dialog), ticks one agent
// and closes it again with Escape (which closes only the menu). The drop-down is on the dialog's "What to do" step; the
// helper goes there and back to the step the dialog was on, so callers can keep filling the name.
import { expect, type Locator, type Page } from "@playwright/test";

export async function pickAgent(page: Page, dialog: Locator, agentId: string): Promise<void> {
  const current = dialog.locator('[data-task-step][aria-current="step"]');
  const back = (await current.count()) > 0 ? await current.getAttribute("data-task-step") : null;
  if (back && back !== "work") await dialog.locator('[data-task-step="work"]').click();
  await dialog.locator("[data-agent-picker]").click();
  const option = page.locator(`[data-agent-option="${agentId}"]`);
  await expect(option).toBeVisible();
  await option.click();
  await page.keyboard.press("Escape");
  await expect(option).toHaveCount(0);
  if (back && back !== "work") await dialog.locator(`[data-task-step="${back}"]`).click();
}
