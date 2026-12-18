import { expect, test } from "@playwright/test";
import { mockTauri } from "./tauri-mock";
import { openTerminal } from "./terminal-helpers";
import { pickAgent } from "./agent-select";

for (const scheme of ["light", "dark"] as const) {
  test(`the task details list Claude team members from a browser fixture (${scheme})`, async ({ page }) => {
    await mockTauri(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openTerminal(page, `demo&renderer=dom&theme=${scheme}`);
    await page.keyboard.press("Control+Alt+Shift+N");
    const dialog = page.getByRole("dialog", { name: "New task" });
    await pickAgent(page, dialog, "claude");
    await dialog.getByRole("textbox", { name: "Task name" }).fill("Claude team fixture");
    await dialog.getByRole("button", { name: "Create task" }).click();
    await expect(dialog).toHaveCount(0);
    const sessionId = await page.evaluate(async () => {
      const client = window.__tesseraAgents;
      const store = window.__tesseraStore;
      if (!client || !store) throw new Error("no browser test clients");
      const task = Object.values(store.getState().projects.tasks).find(
        (candidate) => candidate.name === "Claude team fixture",
      );
      if (!task) throw new Error("Claude team task was not created");
      const deadline = Date.now() + 10_000;
      for (;;) {
        const session = (await client.agentSessionsList(null)).find(
          (candidate) => candidate.task_id === task.id && candidate.status === "idle",
        );
        if (session) return session.id;
        if (Date.now() > deadline) throw new Error("Claude agent session never attached");
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    });
    const updatedSession = await page.evaluate((id) => {
      const store = window.__tesseraStore;
      const session = store?.getState().agentSessions.sessions[id];
      if (!store || !session) throw new Error("Claude session is unavailable");
      const updated = { ...session, external_session_id: "fixture-session-0001" };
      store.dispatch({
        type: "agentSessions/sessionUpserted",
        payload: updated,
      });
      return { agentId: updated.agent_id, taskId: updated.task_id, externalId: updated.external_session_id };
    }, sessionId);
    expect(updatedSession).toMatchObject({
      agentId: "claude",
      externalId: "fixture-session-0001",
    });

    const details = page.locator("[data-details-panel]");
    await expect(details).toBeVisible();
    const lead = details.locator('[data-claude-team-member="team-lead"]');
    await expect(lead).toContainText("In roster");
    await expect(lead).toContainText("Lead");
    const teammate = details.locator('[data-claude-team-member="researcher"]');
    await expect(teammate).toContainText("In roster");
    await expect(teammate).toContainText("Teammate");
    if (process.env.TESSERA_SHOTS_DIR) {
      const { mkdirSync } = await import("node:fs");
      mkdirSync(process.env.TESSERA_SHOTS_DIR, { recursive: true });
      await page.screenshot({
        path: `${process.env.TESSERA_SHOTS_DIR}/58-claude-team-${scheme}.png`,
      });
    }
  });
}
