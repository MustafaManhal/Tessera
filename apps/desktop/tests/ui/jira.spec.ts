import { expect, test } from "@playwright/test";
import { openTerminal } from "./terminal-helpers";

test("Settings: connect a Jira Cloud account and disconnect after confirming", async ({ page }) => {
  await openTerminal(page, "demo&renderer=dom");
  await page.keyboard.press("Control+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Integrations", exact: true }).click();
  const row = settings.locator("[data-jira-row]");
  await expect(row).toBeVisible();
  await row.getByLabel("Jira site URL").fill("https://acme.atlassian.net");
  await row.getByLabel("Atlassian account email").fill("ada@example.com");
  await row.getByLabel("Jira API token").fill("wrong");
  await row.getByRole("button", { name: "Connect" }).click();
  await expect(row.locator("[data-jira-error]")).toContainText("did not accept");
  await row.getByLabel("Jira API token").fill("jira_api_valid");
  await row.getByRole("button", { name: "Connect" }).click();
  await expect(row.locator("[data-jira-account]")).toHaveText("ada@example.com · https://acme.atlassian.net");
  await expect(row.getByLabel("Jira API token")).toHaveCount(0);
  await row.getByRole("button", { name: "Disconnect" }).click();
  await page.getByRole("dialog", { name: "Disconnect Jira?" }).getByRole("button", { name: "Disconnect" }).click();
  await expect(row.getByLabel("Jira site URL")).toBeVisible();
});
