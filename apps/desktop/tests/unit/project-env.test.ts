import { describe, expect, it } from "vitest";
import { envText, parseEnvText } from "../../src/projects/env";

describe("project environment text", () => {
  it("reads NAME=value lines, quotes, export, comments, and reports bad lines", () => {
    const { vars, bad } = parseEnvText(
      '# api\nAPI_URL=http://localhost:4000\nexport MODE="dev mode"\n\n1BAD=x\nnoequals\nAPI_URL=late',
    );
    expect(vars).toEqual([
      { name: "API_URL", value: "late" },
      { name: "MODE", value: "dev mode" },
    ]);
    expect(bad).toEqual([5, 6]);
  });

  it("writes values with spaces quoted so they read back the same", () => {
    const vars = [
      { name: "A", value: "x" },
      { name: "B", value: "two words" },
    ];
    expect(parseEnvText(envText(vars)).vars).toEqual(vars);
  });
});
