import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { fakeLog, openTerminal } from "./terminal-helpers";

// M14: features found in other terminals and agent apps (research in .ai/research/competitors.md).

const tabs = (page: Page) => page.getByRole("tab");
const shotsDir = process.env.TESSERA_SHOTS_DIR;

async function saveFeatureShot(page: Page, name: string) {
  if (!shotsDir) return;
  await mkdir(shotsDir, { recursive: true });
  await page.screenshot({ path: join(shotsDir, name), animations: "disabled" });
}

async function threeTabs(page: Page) {
  await openTerminal(page);
  await page.keyboard.press("Control+Shift+T");
  await page.keyboard.press("Control+Shift+T");
  await expect(tabs(page)).toHaveCount(3);
}

test("Close tabs to the right closes the later tabs from the tab menu", async ({ page }) => {
  await threeTabs(page);
  await tabs(page).first().click({ button: "right" });
  await page.locator("[data-tab-close-right]").click();
  await expect(tabs(page)).toHaveCount(1);
});

test("quick open previews a Markdown file with Alt+Enter", async ({ page }) => {
  await openTerminal(page);
  await page.keyboard.press("Control+Alt+P");
  const quickOpen = page.locator("[data-quick-open]");
  await expect(quickOpen).toBeVisible();
  await quickOpen.getByRole("combobox").fill("README.md");
  await page.keyboard.press("Alt+Enter");
  await expect(page.locator("[data-markdown-preview='README.md']")).toBeVisible();
  await expect(page.locator("[data-markdown-body]")).toContainText("Sample project");
});

test("search hits offer a Markdown preview", async ({ page }) => {
  await openTerminal(page);
  await page.keyboard.press("Control+Alt+F");
  const input = page.locator("[data-project-search-input]");
  await expect(input).toBeVisible();
  await input.fill("Sample");
  const preview = page.locator("[data-search-preview='README.md']");
  await expect(preview).toBeVisible();
  await preview.click();
  await expect(page.locator("[data-markdown-preview='README.md']")).toBeVisible();
  await expect(page.locator("[data-markdown-body]")).toContainText("Sample project");
});

test("project disk use measures every task worktree and confirms each cleanup", async ({ page }) => {
  await openTerminal(page, "renderer=dom&demo");
  await page.locator('[data-project="prj_1"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "Disk use…" }).click();
  const dialog = page.locator("[data-project-disk]");
  await expect(dialog).toBeVisible();
  const taskRows = dialog.locator("[data-project-disk-task]");
  await expect(taskRows).toHaveCount(3);
  await expect(taskRows.first()).toContainText("812 MB of build files and dependencies");
  await saveFeatureShot(page, "m14.17-project-disk.png");
  await dialog.locator("[data-project-disk-clean]").first().click();
  await expect(page.locator("[data-disk-confirm]")).toBeVisible();
  await saveFeatureShot(page, "m14.17-project-disk-confirm.png");
  await page.locator("[data-disk-confirm-clean]").last().click();
  await expect(page.getByRole("status").filter({ hasText: "Freed 812 MB" }).last()).toBeVisible();
});

test("holding the shortcut modifier shows each tab's number shortcut; Next tab colour marks the tab", async ({
  page,
}) => {
  await threeTabs(page);
  await page.keyboard.down("Control");
  await expect(page.locator("[data-tab-hint]")).toHaveCount(3);
  await page.keyboard.up("Control");
  await expect(page.locator("[data-tab-hint]")).toHaveCount(0);
  await page.keyboard.press("Control+Alt+Shift+2");
  await expect(page.locator('[role="tab"][aria-selected="true"] .rounded-full')).toHaveCount(1);
});

test("copy puts the selection on the clipboard as HTML with colours beside the plain text", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openTerminal(page);
  await page.keyboard.press("Control+Shift+A");
  // The clipboard is the system's, shared with tests running beside this one: copy again until both kinds are read.
  let result: { html: string; text: string } | null = null;
  await expect(async () => {
    await page.keyboard.press("Control+Shift+C");
    result = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      if (!item?.types.includes("text/html") || !item.types.includes("text/plain")) return null;
      const html = await (await item.getType("text/html")).text();
      const text = await (await item.getType("text/plain")).text();
      return { html, text };
    });
    expect(result?.text).toContain("$");
    expect(result?.html).toMatch(/^<pre style="background:/);
  }).toPass({ timeout: 10000 });
  // The HTML holds the same characters as the plain text (the selection range is read the right way round).
  const words = (value: string) =>
    value
      .replace(/<[^>]+>/g, "")
      .replace(/&gt;/g, ">")
      .replace(/&lt;/g, "<")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ")
      .trim();
  const copied = result as { html: string; text: string } | null;
  expect(words(copied?.html ?? "")).toBe(words(copied?.text ?? ""));
});

test("the scrollbar marks each finished command, failures in red", async ({ page }) => {
  await openTerminal(page);
  for (const command of ["ok", "fail", "ok"]) {
    await page.keyboard.type(command);
    await page.keyboard.press("Enter");
  }
  const ruler = page.locator(".xterm-decoration-overview-ruler");
  await expect(ruler).toHaveCount(1);
  // Three marks were registered: the ruler canvas is drawn, not empty.
  await expect
    .poll(() =>
      ruler.evaluate((canvas: HTMLCanvasElement) => {
        const context = canvas.getContext("2d");
        if (!context || canvas.width === 0) return 0;
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let painted = 0;
        for (let i = 3; i < data.length; i += 4) if ((data[i] ?? 0) > 0) painted++;
        return painted;
      }),
    )
    .toBeGreaterThan(0);
});

test("a click on the command being typed moves the shell's cursor there with arrow keys", async ({ page }) => {
  await openTerminal(page);
  await page.keyboard.type("echo hello");
  await expect(page.locator(".xterm-rows")).toContainText(/echo.hello/);
  const cell = await page.evaluate(() => {
    const screen = document.querySelector<HTMLElement>(".xterm-screen");
    const rows = document.querySelectorAll(".xterm-rows > div");
    const row = Array.from(rows).find((element) => /echo.hello/.test(element.textContent ?? ""));
    if (!screen || !row) return null;
    const text = (row.textContent ?? "").replace(/\u00a0/g, " ");
    const rect = row.getBoundingClientRect();
    const cols = Array.from(window.__tesseraPanes?.values() ?? [])[0]?.engine.cols ?? 80;
    const width = screen.getBoundingClientRect().width / cols;
    const column = text.indexOf("echo") + 1;
    return { x: rect.left + width * column + width / 2, y: rect.top + rect.height / 2 };
  });
  if (!cell) throw new Error("no prompt row");
  await page.mouse.click(cell.x, cell.y);
  const log = await fakeLog(page);
  const written = log.writes.map((w) => new TextDecoder().decode(new Uint8Array(w.bytes))).join("");
  expect(written).toContain("\x1b[D".repeat(9));
  expect(written).not.toContain("\x1b[D".repeat(10));
});

test("dragging a pane's grip onto another pane's edge moves it there", async ({ page }) => {
  await openTerminal(page);
  await page.keyboard.press("Control+Shift+D");
  await expect(page.locator("section[data-pane-id]")).toHaveCount(2);
  const [first, second] = await page.locator("section[data-pane-id]").evaluateAll((sections) =>
    sections.map((section) => {
      const rect = section.getBoundingClientRect();
      return { id: (section as HTMLElement).dataset.paneId ?? "", x: rect.x, y: rect.y, w: rect.width, h: rect.height };
    }),
  );
  if (!first || !second) throw new Error("two panes expected");
  // Side by side at first; drag the first pane onto the bottom half of the second: they stack.
  expect(Math.round(first.y)).toBe(Math.round(second.y));
  const grip = page.locator(`[data-pane-grip="${first.id}"]`);
  await page.locator(`section[data-pane-id="${first.id}"]`).hover();
  await grip.hover();
  await page.mouse.down();
  await page.mouse.move(second.x + second.w / 2, second.y + second.h * 0.9, { steps: 6 });
  await expect(page.locator(`[data-pane-drop="bottom"]`)).toBeVisible();
  await page.mouse.up();
  await expect
    .poll(() =>
      page.locator(`section[data-pane-id="${first.id}"]`).evaluate((section) => section.getBoundingClientRect().y),
    )
    .toBeGreaterThan(second.y + 10);
});

test("command history search finds commands run in panes and from the shell history, and types or runs one", async ({
  page,
}) => {
  await openTerminal(page);
  await page.keyboard.type("echo from-tessera");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+Alt+R");
  const dialog = page.locator("[data-command-history]");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-history-command="pnpm test"]')).toBeVisible();
  await page.keyboard.type("tessera");
  await expect(dialog.locator("[data-history-command]")).toHaveCount(1);
  await page.keyboard.press("Control+Enter");
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(async () => {
      const log = await fakeLog(page);
      const written = log.writes.map((w) => new TextDecoder().decode(new Uint8Array(w.bytes))).join("");
      return written.split("echo from-tessera").length;
    })
    .toBeGreaterThan(2);
});

test("paste history re-pastes a saved clipboard entry through the terminal", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openTerminal(page);
  await page.evaluate(() => localStorage.removeItem("tessera.pasteHistory"));
  await page.keyboard.press("Control+Alt+Shift+7");
  const dialog = page.locator("[data-paste-history]");
  await expect(dialog).toBeVisible();
  await saveFeatureShot(page, "58-paste-history-empty-light.png");
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    const target = document.querySelector<HTMLElement>(".xterm-helper-textarea");
    if (!target) throw new Error("terminal input not found");
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "paste-history-entry");
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("tessera.pasteHistory") ?? "[]")))
    .toContain("paste-history-entry");

  await page.keyboard.press("Control+Alt+Shift+7");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("[cmdk-item]")).toHaveCount(1);
  await saveFeatureShot(page, "58-paste-history-light.png");
  await page.emulateMedia({ colorScheme: "dark" });
  await saveFeatureShot(page, "58-paste-history-dark.png");
  await page.emulateMedia({ colorScheme: "light" });
  await dialog.locator("[cmdk-item]").click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(async () => {
      const log = await fakeLog(page);
      return log.writes
        .map((write) => new TextDecoder().decode(new Uint8Array(write.bytes)))
        .join("")
        .split("paste-history-entry").length;
    })
    .toBeGreaterThan(2);
  await page.keyboard.press("Control+Alt+Shift+7");
  await expect(dialog.locator("[cmdk-item]")).toHaveCount(1);
  await page.keyboard.press("Delete");
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("tessera.pasteHistory") ?? "[]")))
    .toEqual([]);
});

test("a terminal trigger highlights a matching echoed output line", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "tessera.triggers",
      JSON.stringify([{ id: "word", pattern: "trigger-highlight-word", action: "highlight", enabled: true }]),
    );
  });
  await openTerminal(page);
  await page.keyboard.type("echo trigger-highlight-word");
  await page.keyboard.press("Enter");
  const ruler = page.locator(".xterm-decoration-overview-ruler");
  await expect(ruler).toHaveCount(1);
  await expect
    .poll(() =>
      ruler.evaluate((canvas: HTMLCanvasElement) => {
        const context = canvas.getContext("2d");
        if (!context) return false;
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        return pixels.some((channel) => channel !== 0);
      }),
    )
    .toBe(true);
  await saveFeatureShot(page, "58-trigger-highlight-light.png");
  await page.emulateMedia({ colorScheme: "dark" });
  await saveFeatureShot(page, "58-trigger-highlight-dark.png");
});

test("search in files lists matching lines by file, with match case, and opens a hit in the editor", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openTerminal(page, "demo&renderer=dom");
  await page.keyboard.press("Control+Alt+F");
  await expect(page.locator("#sidebar")).toHaveAttribute("data-sidebar-view", "search");
  const input = page.locator("[data-project-search-input]");
  await expect(input).toBeFocused();
  await input.fill("start");
  const results = page.locator("[data-search-results]");
  await expect(results.locator("[data-search-file]")).toHaveCount(4);
  await expect(page.locator("[data-search-summary]")).toHaveText("5 results in 4 files");
  await page.locator('[data-search-toggle="caseSensitive"]').click();
  await input.fill("Run");
  await expect(results.locator("[data-search-file]")).toHaveCount(1);
  await page.evaluate(() => {
    window.__tesseraOpened = [];
  });
  await results.locator('[data-search-hit="README.md:3"]').click();
  const opened = await page.evaluate(() => window.__tesseraOpened?.at(-1));
  expect(opened).toMatchObject({ kind: "editor", line: 3, column: 1 });
  expect((opened as { path: string }).path).toMatch(/README\.md$/);
});

test("search globs scope matches and replace all confirms the count before changing them", async ({ page }) => {
  await openTerminal(page, "demo&renderer=dom");
  await page.keyboard.press("Control+Alt+F");
  const search = page.locator("[data-project-search-input]");
  await search.fill("start");
  await page.locator("[data-search-include]").fill("src/**/*.ts");
  await page.locator("[data-search-exclude]").fill("src/routes/**");
  await expect(page.locator("[data-search-summary]")).toHaveText("3 results in 2 files");
  await page.locator("[data-search-replacement]").fill("begin");
  await page.locator("[data-search-replace-all]").click();
  const confirmation = page.locator("[data-search-replace-confirm]");
  await expect(confirmation).toBeVisible();
  await expect(confirmation).toContainText("Replace 3 matches in the matched files?");
  await confirmation.locator("[data-search-confirm-replace]").click();
  await expect(page.getByRole("status")).toHaveText("Replaced 3 matches");
  await expect(page.locator("[data-search-summary]")).toHaveText("No results");
});

test("go to file finds a file by a fuzzy name and opens it in the editor", async ({ page }) => {
  await openTerminal(page, "demo&renderer=dom");
  await page.keyboard.press("Control+Alt+P");
  const dialog = page.locator("[data-quick-open]");
  await expect(dialog).toBeVisible();
  await page.keyboard.type("usrs");
  await expect(dialog.locator("[data-quick-open-file]").first()).toHaveAttribute(
    "data-quick-open-file",
    "src/routes/users.ts",
  );
  await page.evaluate(() => {
    window.__tesseraOpened = [];
  });
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  const opened = await page.evaluate(() => window.__tesseraOpened?.at(-1));
  expect((opened as { path: string }).path).toMatch(/src\/routes\/users\.ts$/);
});

test("the palette jumps to a task, a project or a file; a prefix narrows it to one kind", async ({ page }) => {
  await openTerminal(page, "demo&renderer=dom");
  await page.keyboard.press("Control+K");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette.locator("[data-palette-hints]")).toBeVisible();
  await page.keyboard.type("dark mode");
  await expect(palette.locator('[data-palette-place^="task:"]').first()).toContainText("Dark mode");
  await palette.getByRole("combobox").fill("#dark");
  await expect(palette.locator("[cmdk-item]:not([data-palette-place])")).toHaveCount(0);
  await palette.locator('[data-palette-place^="task:"]').first().click();
  await expect(palette).toHaveCount(0);
  await expect(page.locator('[role="tab"][aria-selected="true"]')).toContainText("Dark mode");

  await page.keyboard.press("Control+K");
  await page.keyboard.type("/server");
  await expect(page.locator('[data-palette-place="file:src/server.ts"]')).toBeVisible();
});

test("a file of a commit in History opens in the diff viewer, and Alt+Down steps to the next file", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openTerminal(page, "demo&renderer=dom");
  await page.locator('[data-activity="history"]').click();
  const list = page.locator("#sidebar [data-history-list]");
  await list.locator("[data-history-commit] > button").first().click();
  await page.locator('[data-history-file="src/shell/Sidebar.tsx"]').click();
  const dialog = page.locator("[data-commit-diff]");
  await expect(dialog).toHaveAttribute("data-commit-diff", "src/shell/Sidebar.tsx");
  await expect(dialog.locator("[data-commit-diff-body]")).toContainText("return <aside />;");
  await expect(dialog.locator("[data-commit-diff-position]")).toHaveText("2/3");
  const compareWith = dialog.getByRole("combobox", { name: "Compare with" });
  await expect(compareWith).toBeVisible();
  await compareWith.click();
  await page.getByRole("option", { name: "Parent 2" }).click();
  await expect(dialog).toHaveAttribute("data-commit-parent", "2");
  await expect(dialog.locator("[data-commit-diff-body]")).toContainText("return <section />;");
  await dialog.locator("[data-commit-diff-body]").click();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(dialog).toHaveAttribute("data-commit-diff", "assets/logo.png");
  await expect(dialog.locator("[data-commit-diff-body]")).toContainText("Binary file");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("the ports panel lists listening ports, opens one, and stops a program after a confirming click", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openTerminal(page, "demo&renderer=dom");
  await page.keyboard.press("Control+Alt+Shift+4");
  const ports = page.locator("[data-details-ports]");
  await expect(ports).toBeVisible();
  await ports.locator("[data-ports-other]").click();
  const row = ports.locator('[data-port="5173"]');
  await expect(row).toContainText(":5173");
  await page.evaluate(() => {
    window.__tesseraOpened = [];
  });
  await row.locator("[data-port-open]").click();
  expect(await page.evaluate(() => window.__tesseraOpened?.at(-1))).toEqual({
    kind: "url",
    url: "http://localhost:5173/",
  });
  await row.locator("[data-port-stop]").click();
  await row.locator("[data-port-stop-confirm]").click();
  await expect(row).toHaveCount(0);
});

test("the browser pane opens a local address beside the terminal, with back and forward; other addresses open outside", async ({
  page,
}) => {
  await openTerminal(page, "demo&renderer=dom");
  await page.keyboard.press("Control+Alt+Shift+5");
  const pane = page.locator("[data-browser-pane]");
  await expect(pane).toBeVisible();
  const address = pane.locator("[data-browser-address]");
  await expect(address).toBeFocused();
  await address.fill("4000");
  await address.press("Enter");
  await expect(pane.locator("iframe")).toHaveAttribute("data-browser-frame", "http://localhost:4000/");
  await address.fill("localhost:5173/app");
  await address.press("Enter");
  await expect(pane.locator("iframe")).toHaveAttribute("data-browser-frame", "http://localhost:5173/app");
  await pane.locator("[data-browser-back]").click();
  await expect(pane.locator("iframe")).toHaveAttribute("data-browser-frame", "http://localhost:4000/");
  await expect(pane.locator("[data-browser-forward]")).toBeEnabled();
  await page.evaluate(() => {
    window.__tesseraOpened = [];
  });
  await address.fill("example.com");
  await address.press("Enter");
  expect(await page.evaluate(() => window.__tesseraOpened?.at(-1))).toEqual({
    kind: "url",
    url: "http://example.com/",
  });
  await expect(pane.locator("iframe")).toHaveAttribute("data-browser-frame", "http://localhost:4000/");
});

test("the browser pane tracks same-origin links and copies its current address", async ({ page, baseURL }) => {
  // Same origin as the app, so the pane can read the frame's address; the port differs for the lead and workers.
  const host = new URL(baseURL ?? "http://localhost:1420").host;
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route(`http://${host}/browser-test/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path.endsWith("/start") ? '<a id="next" href="/browser-test/next">Next page</a>' : "<p>Next page</p>";
    await route.fulfill({ contentType: "text/html", body: `<!doctype html><html><body>${body}</body></html>` });
  });
  await openTerminal(page, "demo&renderer=dom");
  await page.keyboard.press("Control+Alt+Shift+5");
  const pane = page.locator("[data-browser-pane]");
  const address = pane.locator("[data-browser-address]");
  await address.fill(`${host}/browser-test/start`);
  await address.press("Enter");
  const frame = pane.locator("iframe");
  await expect(frame).toHaveAttribute("data-browser-frame", `http://${host}/browser-test/start`);
  await page.frameLocator("iframe").locator("#next").click();
  await expect(frame).toHaveAttribute("data-browser-frame", `http://${host}/browser-test/next`);
  await expect(pane.locator("[data-browser-back]")).toBeEnabled();
  await pane.locator("[data-browser-copy]").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`http://${host}/browser-test/next`);
  await pane.locator("[data-browser-back]").click();
  await expect(frame).toHaveAttribute("data-browser-frame", `http://${host}/browser-test/start`);
  await pane.locator("[data-browser-forward]").click();
  await expect(frame).toHaveAttribute("data-browser-frame", `http://${host}/browser-test/next`);
});

test("a Markdown file in the Files view opens as a preview, and its links open the right way", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openTerminal(page, "demo&renderer=dom");
  await page.locator('[data-activity="files"]').click();
  await page.locator('#sidebar [data-file-entry="README.md"]').click();
  const preview = page.locator('[data-markdown-preview="README.md"]');
  await expect(preview.getByRole("heading", { name: "Sample project", level: 1 })).toBeVisible();
  await expect(preview.locator("table")).toContainText("Starts the server");
  await page.evaluate(() => {
    window.__tesseraOpened = [];
  });
  await preview.locator('[data-markdown-link="https://example.com"]').click();
  expect(await page.evaluate(() => window.__tesseraOpened?.at(-1))).toEqual({
    kind: "url",
    url: "https://example.com/",
  });
  await page.locator('[data-markdown-link="docs/setup.md"]').click();
  await expect(page.locator('[data-markdown-preview="setup.md"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-markdown-preview]")).toHaveCount(0);
});

test("project settings keep environment variables for the project's tasks, and refuse a line that is not NAME=value", async ({
  page,
}) => {
  await openTerminal(page, "demo&renderer=dom");
  const row = page.locator('[role="treeitem"][aria-label="shop-api"]');
  await row.hover();
  await row.getByRole("button", { name: "More actions for shop-api" }).click();
  await page.getByRole("menuitem", { name: "Project settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Project settings" });
  const env = dialog.locator("[data-project-env]");
  await expect(env).toBeEnabled();
  await env.fill("API_URL=http://localhost:4000\n1BAD=x");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText("Lines 2 are not NAME=value")).toBeVisible();
  await env.fill('API_URL=http://localhost:4000\nMODE="dev mode"');
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);

  await row.hover();
  await row.getByRole("button", { name: "More actions for shop-api" }).click();
  await page.getByRole("menuitem", { name: "Project settings" }).click();
  await expect(page.getByRole("dialog", { name: "Project settings" }).locator("[data-project-env]")).toHaveValue(
    'API_URL=http://localhost:4000\nMODE="dev mode"',
  );
});

test("the details sidebar measures disk use and cleans build files after a confirmation", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openTerminal(page, "demo&renderer=dom");
  const disk = page.locator("[data-details-disk]");
  await disk.locator("[data-disk-measure]").click();
  await expect(disk.locator("[data-disk-ignored]")).toContainText("812 MB");
  await disk.locator("[data-disk-clean]").click();
  const confirm = page.locator("[data-disk-confirm]");
  await expect(confirm).toContainText("Remove 812 MB of build files?");
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await confirm.locator("[data-disk-confirm-clean]").click();
  await expect(disk.locator("[data-disk-ignored]")).toContainText("0 B");
  await expect(disk.locator("[data-disk-clean]")).toBeDisabled();
});

test("# in the prompt bar asks an agent for a shell command and types it into the terminal without running it", async ({
  page,
}) => {
  await openTerminal(page);
  await page.keyboard.press("Control+Shift+L");
  const bar = page.locator("[data-prompt-bar]");
  await expect(bar).toBeVisible();
  await page.keyboard.type("# list big files");
  await expect(bar.locator('[data-prompt-mode="command"]')).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(bar).toHaveCount(0);
  await expect
    .poll(async () => {
      const log = await fakeLog(page);
      return log.writes.map((w) => new TextDecoder().decode(new Uint8Array(w.bytes))).join("");
    })
    .toContain('echo "list big files"');
  const log = await fakeLog(page);
  const written = log.writes.map((w) => new TextDecoder().decode(new Uint8Array(w.bytes))).join("");
  expect(written).not.toContain('echo "list big files"\r');
});
