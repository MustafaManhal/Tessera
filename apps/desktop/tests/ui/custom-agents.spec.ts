import { join } from "node:path";
import { expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";
import { mockTauri } from "./tauri-mock";
import { openTerminal } from "./terminal-helpers";

// Custom agent definitions (FR-34): the three-step wizard (command, name, prompt), live detection, inline validation,
// edit, delete blocked then allowed, and the new agent appearing in the picker. Runs against the in-memory fake client.

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const dir = process.env.TESSERA_SHOTS_DIR;
  const path = dir ? join(dir, name) : testInfo.outputPath(name);
  await page.screenshot({ path, animations: "disabled" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.open = () => null;
  });
});

async function openAgents(page: Page): Promise<Locator> {
  await openTerminal(page);
  await page.keyboard.press("Control+,");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Agents", exact: true }).click();
  await expect(dialog.locator("[data-agents-page]")).toBeVisible();
  await expect(dialog.locator("[data-agent-id]").first()).toBeVisible();
  return dialog;
}

async function openCustomDialog(page: Page, dialog: Locator): Promise<Locator> {
  await dialog.locator("[data-add-custom-agent]").click();
  const custom = page.locator("[data-custom-agent-dialog]");
  await expect(custom).toBeVisible();
  return custom;
}

const step = (custom: Locator, name: string) => custom.locator(`[data-agent-step="${name}"]`);

/** Opens "More options" on the prompt step. */
async function openMore(custom: Locator): Promise<void> {
  await step(custom, "prompt").click();
  const toggle = custom.locator("[data-agent-more-toggle]");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
}

/** The wizard's happy path: the command, then the name, ending on the prompt step. */
async function fillValid(custom: Locator): Promise<void> {
  await custom.getByLabel("Command", { exact: true }).fill("myagent, myagent-cli");
  await custom.locator("[data-agent-next]").click();
  await custom.getByLabel("Name").fill("My Agent");
  await custom.locator("[data-agent-next]").click();
  await expect(step(custom, "prompt")).toHaveAttribute("aria-current", "step");
}

test("adds a custom agent end to end and it shows in the picker", async ({ page }, testInfo) => {
  await mockTauri(page, { settings_get: {} });
  const dialog = await openAgents(page);
  const custom = await openCustomDialog(page, dialog);

  // Step 1: the command. Tessera looks it up while the user types: not found, then found once installed.
  await expect(step(custom, "command")).toHaveAttribute("aria-current", "step");
  await expect(custom.getByRole("button", { name: "Save agent" })).toHaveCount(0);
  await custom.getByLabel("Command", { exact: true }).fill("myagent");
  await expect(custom.locator("[data-test-result='missing']")).toContainText("Not found");
  await expect(custom.locator("[data-definition-test]")).toContainText("install it later");
  await page.evaluate(() => window.__tesseraAgents?.installedBinaries.add("myagent"));
  await custom.getByRole("button", { name: "Check again" }).click();
  await expect(custom.locator("[data-test-result='found']")).toContainText("Found");
  await expect(custom.locator("[data-test-result='found']")).toContainText("1.0.0");
  await shot(page, testInfo, "custom-agent-step-command.png");

  // Step 2: the name, filled in from the command.
  await custom.getByLabel("Command", { exact: true }).press("Enter");
  await expect(step(custom, "name")).toHaveAttribute("aria-current", "step");
  await expect(custom.getByLabel("Name")).toHaveValue("Myagent");
  await custom.getByLabel("Name").fill("My Agent");
  await custom.locator("[data-agent-next]").click();

  // Step 3: how the prompt is passed; the usual choice is already picked, the rest waits under More options.
  await expect(custom.locator('[data-prompt-mode="arg"] input')).toBeChecked();
  await custom.locator('[data-prompt-mode="type"]').click();
  await expect(custom.locator('[data-prompt-mode="type"] input')).toBeChecked();
  await expect(custom.getByLabel("ID", { exact: true })).toHaveCount(0);
  await openMore(custom);
  await expect(custom.getByLabel("ID", { exact: true })).toHaveValue("my-agent");
  await expect(custom.getByLabel("Version command")).toHaveValue("myagent --version");
  await shot(page, testInfo, "custom-agent-step-prompt.png");

  await custom.getByRole("button", { name: "Save agent" }).click();
  await expect(custom).toHaveCount(0);

  // The catalog row appears with the Custom badge and its detection result.
  const row = dialog.locator('[data-agent-id="my-agent"]');
  await expect(row).toContainText("My Agent");
  await expect(row).toContainText("Custom");
  await expect(row).toContainText("1.0.0");
  await row.click();
  const detail = dialog.locator("[data-agent-detail]");
  await expect(detail).toContainText("Custom");
  await expect(detail.locator("[data-edit-agent]")).toBeVisible();
  await expect(detail.locator("[data-delete-agent]")).toBeVisible();
  await shot(page, testInfo, "custom-agent-added.png");

  // It is launchable: the picker lists its auto-created default profile.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Control+Alt+Shift+D");
  const picker = page.locator("[data-agent-picker]");
  await expect(picker).toBeVisible();
  await picker.getByRole("combobox").click();
  await expect(page.getByRole("option", { name: "My Agent · Default" })).toBeVisible();
  await page.keyboard.press("Escape");
});

test("shows inline validation errors and refuses a bundled id without override", async ({ page }) => {
  await mockTauri(page, { settings_get: {} });
  const dialog = await openAgents(page);
  const custom = await openCustomDialog(page, dialog);

  // Next refuses an empty command; Save on the last step brings the first bad field's step forward.
  await custom.locator("[data-agent-next]").click();
  await expect(custom.getByLabel("Command", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await step(custom, "prompt").click();
  await custom.getByRole("button", { name: "Save agent" }).click();
  await expect(custom.locator("[data-form-error]")).toContainText("Fix the highlighted fields");
  await expect(step(custom, "command")).toHaveAttribute("aria-current", "step");
  await expect(custom.getByLabel("Command", { exact: true })).toHaveAttribute("aria-invalid", "true");

  // A bundled id flags the id field until the override switch is ticked.
  await fillValid(custom);
  await openMore(custom);
  await custom.getByLabel("ID", { exact: true }).fill("claude");
  await expect(custom.getByLabel("ID", { exact: true })).toHaveValue("claude");
  await custom.getByRole("button", { name: "Save agent" }).click();
  await expect(custom.locator("[data-bundled-id]")).toBeVisible();
  await custom.getByRole("switch").click();
  await custom.getByRole("button", { name: "Save agent" }).click();
  await expect(custom).toHaveCount(0);
  await expect(dialog.locator('[data-agent-id="claude"]')).toContainText("Override");
});

test("edits a custom agent and deletes it once profiles are gone", async ({ page }, testInfo) => {
  await mockTauri(page, { settings_get: {} });
  const dialog = await openAgents(page);
  const custom = await openCustomDialog(page, dialog);
  await fillValid(custom);
  await page.evaluate(() => window.__tesseraAgents?.installedBinaries.add("myagent"));
  await custom.getByRole("button", { name: "Save agent" }).click();
  await expect(custom).toHaveCount(0);

  // Delete is blocked while the auto-created default profile exists.
  const row = dialog.locator('[data-agent-id="my-agent"]');
  await row.click();
  await dialog.locator("[data-agent-detail] [data-delete-agent]").click();
  const confirm = page.locator("[data-delete-agent-dialog]");
  await expect(confirm.locator("[data-delete-blocked]")).toContainText("Default");
  await expect(confirm.locator("[data-delete-agent-confirm]")).toBeDisabled();
  await shot(page, testInfo, "custom-agent-delete-blocked.png");
  await confirm.getByRole("button", { name: "Keep agent" }).click();

  // Remove the profile, then delete succeeds.
  const detail = dialog.locator("[data-agent-detail]");
  await detail.getByRole("button", { name: /Delete profile: Default/ }).click();
  await detail.getByRole("button", { name: "Delete", exact: true }).last().click();
  await detail.locator("[data-delete-agent]").click();
  const confirm2 = page.locator("[data-delete-agent-dialog]");
  await expect(confirm2.locator("[data-delete-blocked]")).toHaveCount(0);
  await confirm2.locator("[data-delete-agent-confirm]").click();
  await expect(dialog.locator('[data-agent-id="my-agent"]')).toHaveCount(0);
  await expect(dialog.locator("[data-agent-count]")).toContainText("3 of 10 installed");
});

test("edit reloads the stored definition", async ({ page }) => {
  await mockTauri(page, { settings_get: {} });
  const dialog = await openAgents(page);
  const custom = await openCustomDialog(page, dialog);
  await fillValid(custom);
  await openMore(custom);
  await custom.getByLabel("Model flag").fill("--model");
  await custom.getByRole("button", { name: "Save agent" }).click();
  await expect(custom).toHaveCount(0);

  await dialog.locator('[data-agent-id="my-agent"]').click();
  await dialog.locator("[data-agent-detail] [data-edit-agent]").click();
  const edit = page.locator("[data-custom-agent-dialog]");
  await expect(edit.getByLabel("Command", { exact: true })).toHaveValue("myagent, myagent-cli");
  // Editing the command keeps the stored name and id.
  await step(edit, "name").click();
  await expect(edit.getByLabel("Name")).toHaveValue("My Agent");
  await openMore(edit);
  await expect(edit.getByLabel("ID", { exact: true })).toHaveValue("my-agent");
  await expect(edit.getByLabel("Model flag")).toHaveValue("--model");
  await step(edit, "name").click();
  await edit.getByLabel("Name").fill("My Agent Two");
  await edit.getByRole("button", { name: "Save agent" }).click();
  await expect(edit).toHaveCount(0);
  await expect(dialog.locator('[data-agent-id="my-agent"]')).toContainText("My Agent Two");
});

for (const scheme of ["light", "dark"] as const) {
  for (const [width, height] of [
    [1280, 800],
    [900, 600],
  ] as const) {
    test(`screenshot ${scheme} ${width}×${height}`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height });
      await mockTauri(page, { settings_get: {} });
      const dialog = await openAgents(page);
      const custom = await openCustomDialog(page, dialog);
      await fillValid(custom);
      await shot(page, testInfo, `custom-agent-${scheme}-${width}x${height}.png`);
    });
  }
}
