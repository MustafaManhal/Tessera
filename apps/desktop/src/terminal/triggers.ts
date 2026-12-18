import type { TerminalEngine } from "@tessera/term";
import { t } from "@tessera/ui";
import { isPaneVisible } from "../layout";
import { notifications } from "../notify";
import { store } from "../store";
import { readTerminalTheme } from "./theme";

const KEY = "tessera.triggers";
const CHANGE_EVENT = "tessera:triggers-updated";
const MAX_PATTERN_LENGTH = 256;
const MAX_LINES_PER_FRAME = 200;
const NOTIFY_INTERVAL_MS = 10_000;

export interface TriggerRule {
  id: string;
  pattern: string;
  action: "highlight" | "notify";
  enabled: boolean;
}

function assertSafePattern(pattern: string): RegExp {
  if (!pattern.trim()) throw new Error(t("triggers.error.empty"));
  if (pattern.length > MAX_PATTERN_LENGTH) throw new Error(t("triggers.error.length"));

  let regex: RegExp;
  try {
    regex = new RegExp(pattern, "i");
  } catch {
    throw new Error(t("triggers.error.invalid"));
  }

  if (/\\[1-9]|\\k<|\(\?[=!<]/.test(pattern)) throw new Error(t("triggers.error.unsafe"));

  let escaped = false;
  let inClass = false;
  let variableQuantifiers = 0;
  const groups: { quantified: boolean; alternation: boolean }[] = [];
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (character === "\\") {
      escaped = true;
      continue;
    }
    if (character === "[" && !inClass) {
      inClass = true;
      continue;
    }
    if (character === "]" && inClass) {
      inClass = false;
      continue;
    }
    if (inClass) continue;
    if (character === "(") {
      groups.push({ quantified: false, alternation: false });
    } else if (character === "|") {
      const current = groups.at(-1);
      if (current) current.alternation = true;
    } else if (character === ")") {
      const group = groups.pop();
      const following = pattern[index + 1];
      if (group && (following === "*" || following === "+" || following === "{")) {
        if (group.quantified || group.alternation) throw new Error(t("triggers.error.unsafe"));
        if (following === "*" || following === "+") variableQuantifiers += 1;
      }
      const parent = groups.at(-1);
      if (group?.quantified && parent) parent.quantified = true;
    } else if (character === "*" || character === "+") {
      variableQuantifiers += 1;
      const current = groups.at(-1);
      if (current) current.quantified = true;
    } else if (
      character === "?" &&
      pattern[index - 1] !== "(" &&
      pattern[index - 1] !== "*" &&
      pattern[index - 1] !== "+"
    ) {
      variableQuantifiers += 1;
      const current = groups.at(-1);
      if (current) current.quantified = true;
    } else if (character === "{") {
      const quantifier = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(index));
      if (quantifier) {
        const minimum = Number(quantifier[1]);
        const maximum = quantifier[2] ? Number(quantifier[2]) : Number(quantifier[1]);
        if (maximum > 100) throw new Error(t("triggers.error.unsafe"));
        if (quantifier[2] === "" || maximum !== minimum) variableQuantifiers += 1;
        const current = groups.at(-1);
        if (current) current.quantified = true;
        index += quantifier[0].length - 1;
      }
    }
  }
  if (variableQuantifiers > 1) throw new Error(t("triggers.error.unsafe"));

  const started = performance.now();
  regex.test(`${"a".repeat(256)}!`);
  if (performance.now() - started > 1) throw new Error(t("triggers.error.slow"));
  return regex;
}

export function compileTrigger(pattern: string): RegExp {
  return assertSafePattern(pattern);
}

function validRule(value: unknown): value is TriggerRule {
  if (typeof value !== "object" || value === null) return false;
  const rule = value as TriggerRule;
  if (
    typeof rule.id !== "string" ||
    typeof rule.pattern !== "string" ||
    (rule.action !== "highlight" && rule.action !== "notify") ||
    typeof rule.enabled !== "boolean"
  ) {
    return false;
  }
  try {
    compileTrigger(rule.pattern);
    return true;
  } catch {
    return false;
  }
}

export function loadTriggers(): TriggerRule[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(validRule) : [];
  } catch {
    return [];
  }
}

export function saveTriggers(rules: TriggerRule[]): void {
  for (const rule of rules) compileTrigger(rule.pattern);
  localStorage.setItem(KEY, JSON.stringify(rules));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function shouldNotifyTrigger(lastNotified: Map<string, number>, key: string, now: number): boolean {
  const previous = lastNotified.get(key);
  if (previous !== undefined && now - previous < NOTIFY_INTERVAL_MS) return false;
  lastNotified.set(key, now);
  return true;
}

export function watchTriggers(engine: TerminalEngine, paneId: string): () => void {
  let rules = loadTriggers()
    .filter((rule) => rule.enabled)
    .map((rule) => ({ rule, regex: compileTrigger(rule.pattern) }));
  let nextLine = engine.cursor.line;
  let bufferedLine = "";
  let frame = 0;
  let disposed = false;
  const decorations = new Set<{ dispose(): void }>();
  const lastNotified = new Map<string, number>();

  const evaluate = (line: string, lineNumber: number) => {
    for (const { rule, regex } of rules) {
      if (!regex.test(line)) continue;
      if (rule.action === "highlight") {
        const marker = engine.registerMarker(lineNumber - engine.cursor.line);
        if (!marker) continue;
        const decoration = engine.registerDecoration({
          marker,
          width: engine.cols,
          height: 1,
          layer: "bottom",
          overviewRuler: { color: "yellow", position: "full" },
        });
        if (!decoration) continue;
        decorations.add(decoration);
        decoration.onRender((element) => {
          element.style.backgroundColor = `color-mix(in srgb, ${readTerminalTheme().yellow} 24%, transparent)`;
        });
      } else {
        const state = store.getState();
        const tab = state.layout.tabs.find((item) => item.id === state.layout.activeTab);
        const focused = tab?.focusedPane === paneId && isPaneVisible(state.layout, paneId) && state.ui.windowFocused;
        if (!focused && shouldNotifyTrigger(lastNotified, `${paneId}:${rule.id}`, Date.now())) {
          notifications().notify({
            paneId,
            title: "",
            body: t("triggers.matched", { pattern: rule.pattern }),
            badge: "notification",
            source: "program",
          });
        }
      }
    }
  };

  const process = () => {
    frame = 0;
    if (disposed) return;
    let processed = 0;
    while (nextLine < engine.cursor.line && processed < MAX_LINES_PER_FRAME) {
      const line = engine.line(nextLine);
      if (!line) {
        bufferedLine = "";
      } else {
        if (!line.wrapped && bufferedLine) evaluate(bufferedLine, nextLine - 1);
        bufferedLine += line.text;
      }
      nextLine += 1;
      processed += 1;
    }
    const active = engine.line(engine.cursor.line);
    if (bufferedLine && active && !active.wrapped) {
      evaluate(bufferedLine, nextLine - 1);
      bufferedLine = "";
    }
    if (nextLine < engine.cursor.line) schedule();
  };

  const schedule = () => {
    if (frame || disposed) return;
    frame = requestAnimationFrame(process);
  };
  const viewport = engine.onViewportChange(schedule);
  const changed = () => {
    rules = loadTriggers()
      .filter((rule) => rule.enabled)
      .map((rule) => ({ rule, regex: compileTrigger(rule.pattern) }));
  };
  window.addEventListener(CHANGE_EVENT, changed);
  return () => {
    disposed = true;
    if (frame) cancelAnimationFrame(frame);
    viewport.dispose();
    window.removeEventListener(CHANGE_EVENT, changed);
    for (const decoration of decorations) decoration.dispose();
  };
}
