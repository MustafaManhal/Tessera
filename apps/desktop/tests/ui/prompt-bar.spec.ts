import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { mockTauri } from "./tauri-mock";
import { fakeLog, openTerminal } from "./terminal-helpers";
import { pickAgent } from "./agent-select";

// The prompt bar and library (brief 33, FR-40/FR-43/FR-16): Ctrl+L sends bracketed-paste text to running agent
// panes, walks history with ↑/↓, and the library CRUDs prompts with variable preview.

const SHOTS = process.env.TESSERA_SHOTS_DIR ?? ".ai/agent-lead/briefs/shots/33";

const tree = (page: Page) => page.getByRole("tree", { name: "Projects and tasks" });

async function demoReady(page: Page, openPrompt = false, theme?: "light" | "dark") {
  // The prompt library is an optional feature, off until turned on in Settings.
  await openTerminal(
    page,
    `demo&renderer=dom&features=prompts${theme ? `&theme=${theme}` : ""}${openPrompt ? "&prompt=1" : ""}`,
  );
  await expect(tree(page).getByRole("treeitem", { name: /Dark mode/ })).toBeVisible();
}

async function newTaskWithAgent(page: Page, name: string, agentId = "claude") {
  await page.keyboard.press("Control+Alt+Shift+N");
  const dialog = page.getByRole("dialog", { name: "New task" });
  await expect(dialog).toBeVisible();
  await pickAgent(page, dialog, agentId);
  await dialog.getByRole("textbox", { name: "Task name" }).fill(name);
  await dialog.getByRole("button", { name: "Create task" }).click();
  await expect(dialog).toHaveCount(0);
}

async function sessionIds(page: Page, count = 1): Promise<string[]> {
  return page.evaluate(async (count) => {
    const client = window.__tesseraAgents;
    if (!client) throw new Error("no fake agents client");
    const deadline = Date.now() + 10_000;
    for (;;) {
      const sessions = (await client.agentSessionsList(null)).filter((s) => s.task_id !== null && s.pane_session_id);
      if (sessions.length >= count) return sessions.map((s) => s.id);
      if (Date.now() > deadline) throw new Error("agent sessions never attached");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }, count);
}

/** Every decoded write the fake PTYs received. */
async function allWrites(page: Page): Promise<string> {
  const log = await fakeLog(page);
  const decoder = new TextDecoder();
  return log.writes.map((write) => decoder.decode(new Uint8Array(write.bytes))).join("");
}

const bar = (page: Page) => page.locator("[data-prompt-bar]");
const input = (page: Page) => page.locator("[data-prompt-input]");

async function stubSpeechRecognition(page: Page) {
  await page.addInitScript(() => {
    type Result = ArrayLike<{ transcript: string }> & { isFinal: boolean };
    type ResultEvent = { results: ArrayLike<Result> };
    type ErrorEvent = { error: string };
    class RecognitionStub {
      static latest: RecognitionStub | null = null;
      continuous = false;
      interimResults = false;
      lang = "";
      onresult: ((event: ResultEvent) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      onend: (() => void) | null = null;
      stopCalls = 0;
      constructor() {
        RecognitionStub.latest = this;
      }
      start() {}
      stop() {
        this.stopCalls += 1;
        this.onend?.();
      }
      emit(transcript: string, isFinal: boolean) {
        const result: Result = Object.assign([{ transcript }], { isFinal });
        this.onresult?.({ results: [result] });
      }
      fail(error: string) {
        this.onerror?.({ error });
        this.onend?.();
      }
    }
    const target = window as Window & { __recognitionStub?: RecognitionStub };
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: RecognitionStub });
    Object.defineProperty(window, "webkitSpeechRecognition", { configurable: true, value: RecognitionStub });
    Object.defineProperty(target, "__recognitionStub", {
      configurable: true,
      get: () => RecognitionStub.latest,
    });
  });
}

test.beforeEach(async ({ page }) => {
  await mockTauri(page);
});

test("sends bracketed paste + Enter to the focused agent and records history", async ({ page }) => {
  await demoReady(page);
  await newTaskWithAgent(page, "Prompt target");
  await sessionIds(page);
  await page.keyboard.press("Control+Shift+L");
  await expect(bar(page)).toBeVisible();
  await input(page).fill("run the tests");
  await page.keyboard.press("Enter");
  await expect(bar(page)).toHaveCount(0);
  const writes = await allWrites(page);
  expect(writes).toContain("\x1b[200~run the tests\x1b[201~\r");
  // History row recorded.
  const history = await page.evaluate(async () => (await window.__tesseraPrompts?.history(10)) ?? []);
  expect(history[0]?.text).toBe("run the tests");
  // prompt_sent is recorded backend-side; the paste assertion above is the delivery contract.
});

for (const scheme of ["light", "dark"] as const) {
  test(`voice action previews speech and Escape stops recording (${scheme})`, async ({ page }) => {
    await stubSpeechRecognition(page);
    await demoReady(page, false, scheme);
    await page.keyboard.press("Control+K");
    await page.getByPlaceholder(/palette|command/i).fill("voice input");
    await page.keyboard.press("Enter");
    await expect(bar(page)).toBeVisible();
    await expect(bar(page).locator("[data-prompt-voice-listening]")).toBeVisible();
    await expect(bar(page).locator('[data-prompt-voice][aria-pressed="true"]')).toBeVisible();
    await page.evaluate(() => {
      const stub = (window as Window & { __recognitionStub?: { emit: (text: string, final: boolean) => void } })
        .__recognitionStub;
      if (!stub) throw new Error("voice recognition was not started");
      stub.emit("Hello", false);
    });
    await expect(input(page)).toHaveValue("Hello");
    await page.evaluate(() => {
      const stub = (window as Window & { __recognitionStub?: { emit: (text: string, final: boolean) => void } })
        .__recognitionStub;
      if (!stub) throw new Error("voice recognition was not started");
      stub.emit("Hello Tessera", true);
    });
    await expect(input(page)).toHaveValue("Hello Tessera");
    if (process.env.TESSERA_SHOTS_DIR) {
      const { mkdirSync } = await import("node:fs");
      mkdirSync(process.env.TESSERA_SHOTS_DIR, { recursive: true });
      await page.screenshot({
        path: `${process.env.TESSERA_SHOTS_DIR}/58-voice-${scheme}.png`,
      });
    }
    await input(page).press("Escape");
    await expect(bar(page)).toBeVisible();
    await expect(bar(page).locator('[data-prompt-voice][aria-pressed="false"]')).toBeVisible();
  });
}

for (const [name, userAgent, hint] of [
  ["macOS", "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)", "Fn twice"],
  ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Win+H"],
] as const) {
  test(`voice fallback shows the ${name} dictation shortcut`, async ({ page }) => {
    await page.addInitScript((ua) => {
      Object.defineProperty(navigator, "userAgent", { configurable: true, value: ua });
      Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: undefined });
      Object.defineProperty(window, "webkitSpeechRecognition", { configurable: true, value: undefined });
    }, userAgent);
    await demoReady(page, true);
    await bar(page).getByRole("button", { name: "Start voice input" }).click();
    await expect(bar(page).locator("[data-prompt-voice-hint]")).toContainText(hint);
  });
}

test("voice input reports denied microphone permission", async ({ page }) => {
  await stubSpeechRecognition(page);
  await demoReady(page, true);
  await bar(page).getByRole("button", { name: "Start voice input" }).click();
  await page.evaluate(() => {
    const stub = (window as Window & { __recognitionStub?: { fail: (error: string) => void } }).__recognitionStub;
    if (!stub) throw new Error("voice recognition was not started");
    stub.fail("not-allowed");
  });
  await expect(bar(page).locator("[data-prompt-voice-error]")).toContainText("permission was denied");
});

test("sends to two agents with the All chip", async ({ page }) => {
  await demoReady(page);
  // A task gets one agent: two tasks give two agents.
  await newTaskWithAgent(page, "First agent", "claude");
  await newTaskWithAgent(page, "Second agent", "codex");
  await sessionIds(page, 2);
  await page.keyboard.press("Control+Shift+L");
  await expect(bar(page)).toBeVisible();
  // The All chip selects every agent in every task.
  await bar(page).locator("[data-target-all]").click();
  await input(page).fill("status?");
  await input(page).press("Enter");
  await expect(bar(page)).toHaveCount(0);
  const writes = await allWrites(page);
  const count = writes.split("\x1b[200~status?\x1b[201~\r").length - 1;
  expect(count).toBe(2);
});

test("arrow up/down walks history at the caret edges", async ({ page }) => {
  await demoReady(page);
  await newTaskWithAgent(page, "History walk");
  await sessionIds(page);
  await page.keyboard.press("Control+Shift+L");
  await input(page).fill("first prompt");
  await page.keyboard.press("Enter");
  await expect(bar(page)).toHaveCount(0);
  await page.keyboard.press("Control+Shift+L");
  await input(page).press("ArrowUp");
  await expect(input(page)).toHaveValue("first prompt");
  await input(page).press("ArrowDown");
  await expect(input(page)).toHaveValue("");
});

test("words to command lets the user choose and remembers an installed agent", async ({ page }) => {
  await demoReady(page);
  await page.keyboard.press("Control+Shift+L");
  await input(page).fill("# print the date");
  const picker = bar(page).locator("[data-command-agent-picker]");
  await expect(picker).toBeVisible();
  await picker.click();
  await page.getByRole("menuitemradio", { name: "OpenAI Codex" }).click();
  if (process.env.TESSERA_SHOTS_DIR) {
    await mkdir(process.env.TESSERA_SHOTS_DIR, { recursive: true });
    await page.screenshot({
      path: join(process.env.TESSERA_SHOTS_DIR, "m14.18-words-to-command.png"),
      animations: "disabled",
    });
  }
  expect(await page.evaluate(() => localStorage.getItem("tessera.wordsToCommand.agent"))).toBe("codex");
  await input(page).press("Enter");
  await expect(bar(page)).toHaveCount(0);
  await expect.poll(() => allWrites(page)).toContain('echo "print the date"');

  await demoReady(page);
  await page.keyboard.press("Control+Shift+L");
  await input(page).fill("# print the date");
  await expect(bar(page).locator("[data-command-agent-picker]")).toContainText("OpenAI Codex");
});

test("the library CRUDs prompts, previews variables and fills the bar", async ({ page }) => {
  await demoReady(page);
  // Open the library from the palette.
  await page.keyboard.press("Control+K");
  await page.getByPlaceholder(/palette|command/i).fill("prompt library");
  await page.keyboard.press("Enter");
  const dialog = page.locator("[data-prompt-library]");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "New prompt" }).click();
  await dialog.getByLabel("Name").fill("Review ask");
  await dialog.locator("textarea").first().fill("Review {{task}} on {{branch}}");
  // Variable preview filled with the first task's values.
  await expect(dialog.locator("[data-variable-preview]")).toContainText("Review ");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.locator("[data-prompt-entry]")).toHaveCount(1);
  // Use in prompt bar fills the bar input.
  await dialog.getByRole("button", { name: "Send" }).first().click();
  await expect(bar(page)).toBeVisible();
  await expect(input(page)).toHaveValue("Review {{task}} on {{branch}}");
  await page.keyboard.press("Escape");
  // Delete with confirmation.
  await page.keyboard.press("Control+K");
  await page.getByPlaceholder(/palette|command/i).fill("prompt library");
  await page.keyboard.press("Enter");
  await expect(dialog.locator("[data-prompt-entry]")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Delete" }).click();
  await dialog.getByRole("button", { name: "Delete" }).last().click();
  await expect(dialog.locator("[data-prompt-entry]")).toHaveCount(0);
});

test("Use in new task opens the dialog with the body as the prompt", async ({ page }) => {
  await demoReady(page);
  await page.evaluate(async () => {
    const client = window.__tesseraPrompts;
    if (!client) throw new Error("no fake prompts client");
    await client.save({ name: "Nudge", body: "Please continue", tags: [] });
  });
  await page.keyboard.press("Control+K");
  await page.getByPlaceholder(/palette|command/i).fill("prompt library");
  await page.keyboard.press("Enter");
  const dialog = page.locator("[data-prompt-library]");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Use in new task" }).click();
  const newTask = page.getByRole("dialog", { name: "New task" });
  await expect(newTask).toBeVisible();
  await newTask.locator('[data-task-step="work"]').click();
  await expect(newTask.locator("textarea")).toHaveValue("Please continue");
});

test("the palette lists Send to agent and the prompt bar action", async ({ page }) => {
  await demoReady(page);
  await page.keyboard.press("Control+K");
  const palette = page.getByRole("dialog").or(page.locator("[role=listbox]").first());
  await expect(page.getByText("Send a prompt to agents").first()).toBeVisible();
  await expect(page.getByText("Send to agent").first()).toBeVisible();
  void palette;
});

for (const [scheme, size] of [
  ["light", { width: 1280, height: 800 }],
  ["light", { width: 900, height: 600 }],
  ["dark", { width: 1280, height: 800 }],
  ["dark", { width: 900, height: 600 }],
] as const) {
  test(`screenshot ${scheme} ${size.width}x${size.height}: prompt bar open`, async ({ page }) => {
    await page.setViewportSize(size);
    await openTerminal(page, `demo&renderer=dom&theme=${scheme}&features=prompts`);
    await expect(tree(page).getByRole("treeitem", { name: /Dark mode/ })).toBeVisible();
    await newTaskWithAgent(page, "Shot task");
    await sessionIds(page);
    await page.keyboard.press("Control+Shift+L");
    await expect(bar(page)).toBeVisible();
    await page.waitForTimeout(300);
    const dir = SHOTS.startsWith("/") ? SHOTS : `${process.cwd()}/../../${SHOTS}`;
    const { mkdirSync } = await import("node:fs");
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: `${dir}/bar-${scheme}-${size.width}x${size.height}.png` });
  });
}

for (const [scheme, size] of [
  ["light", { width: 1280, height: 800 }],
  ["dark", { width: 1280, height: 800 }],
] as const) {
  test(`screenshot ${scheme} ${size.width}x${size.height}: prompt library`, async ({ page }) => {
    await page.setViewportSize(size);
    await openTerminal(page, `demo&renderer=dom&theme=${scheme}&features=prompts`);
    await expect(tree(page).getByRole("treeitem", { name: /Dark mode/ })).toBeVisible();
    await page.evaluate(async () => {
      const client = window.__tesseraPrompts;
      if (!client) throw new Error("no fake prompts client");
      await client.save({ name: "Review ask", body: "Review {{task}} on {{branch}}", tags: ["git"] });
      await client.save({ name: "Ship it", body: "Run the suite and open a PR", tags: [] });
    });
    await page.keyboard.press("Control+Shift+,");
    await expect(page.locator("[data-prompt-library]")).toBeVisible();
    await page.waitForTimeout(300);
    const dir = SHOTS.startsWith("/") ? SHOTS : `${process.cwd()}/../../${SHOTS}`;
    const { mkdirSync } = await import("node:fs");
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: `${dir}/library-${scheme}-${size.width}x${size.height}.png` });
  });
}
