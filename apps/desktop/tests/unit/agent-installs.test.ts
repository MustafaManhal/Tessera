import { afterEach, describe, expect, it } from "vitest";
import { FakeAgentsClient } from "../../src/agents/fake";
import { installState, onAgentInstalled, resetInstalls, startInstall, syncInstalls } from "../../src/agents/installs";
import { setAgentsClient } from "../../src/agents/service";

afterEach(() => {
  resetInstalls();
  setAgentsClient(null);
});

describe("syncInstalls", () => {
  it("shows an install the backend runs though this window did not start it, until it ends", async () => {
    const client = new FakeAgentsClient();
    client.installDelayMs = 50;
    setAgentsClient(client);
    // Started before the window reloaded: the backend runs it and this window's store knows nothing of it.
    const backendRun = client.agentInstall("amp");
    const installed: string[] = [];
    const stop = onAgentInstalled((id) => installed.push(id));

    await syncInstalls();
    expect(installState("amp")).toEqual({ status: "running", action: "install" });

    // Install clicked meanwhile does not start a second run.
    await expect(startInstall({ id: "amp", name: "Amp" })).resolves.toBe(false);
    expect(installState("amp")).toEqual({ status: "running", action: "install" });

    await backendRun;
    await syncInstalls();
    expect(installState("amp")).toBeUndefined();
    expect(installed).toEqual(["amp"]);
    stop();
  });

  it("leaves an install this window started to its own promise", async () => {
    const client = new FakeAgentsClient();
    client.installDelayMs = 30;
    setAgentsClient(client);
    const run = startInstall({ id: "amp", name: "Amp" });
    await syncInstalls();
    expect(installState("amp")).toEqual({ status: "running", action: "install" });
    await expect(run).resolves.toBe(true);
    expect(installState("amp")).toBeUndefined();
  });
});
