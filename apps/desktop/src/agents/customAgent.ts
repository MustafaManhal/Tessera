// The custom-agent dialog's draft state and validation (FR-34), kept pure so unit tests cover the rules the
// backend enforces in `definition.rs`: id charset, required fields, prompt modes, regex, and the bundled-id
// override consent.
import { parseArgs } from "./args";
import type { AgentDefinitionInput, AgentHooks } from "./types";

export type PromptModeChoice = "arg" | "stdin" | "type";

export interface CustomAgentDraft {
  name: string;
  id: string;
  /** True once the user edited the id by hand; the name stops deriving it. */
  idEdited: boolean;
  /** True once the user typed a name; the command stops deriving it. */
  nameEdited: boolean;
  /** True once the user edited the version command; the command stops deriving it. */
  versionEdited: boolean;
  binariesText: string;
  versionCmdText: string;
  promptMode: PromptModeChoice;
  modelFlag: string;
  resumeText: string;
  yoloFlagsText: string;
  readyPattern: string;
  installUrl: string;
  docsUrl: string;
  icon: string;
  allowOverride: boolean;
  /** The loaded definition's hooks, kept on save (a bundled agent's edit must not turn its status hooks off). */
  hooks: AgentHooks;
  /** A prompt mode the dialog cannot show (`flag:--prompt`), kept on save until the user picks another one. */
  keepPromptMode: string | null;
}

export type DraftErrors = Partial<Record<keyof CustomAgentDraft | "form", string>>;

/** Lower-case letters, digits and dashes — the same rule `valid_id` applies in Rust. */
export const ID_PATTERN = /^[a-z0-9-]{1,64}$/;

/** "My Agent CLI" → "my-agent-cli"; the id stays editable afterwards. */
export function deriveId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function emptyDraft(): CustomAgentDraft {
  return {
    name: "",
    id: "",
    idEdited: false,
    nameEdited: false,
    versionEdited: false,
    binariesText: "",
    versionCmdText: "",
    promptMode: "arg",
    modelFlag: "",
    resumeText: "",
    yoloFlagsText: "",
    readyPattern: "",
    installUrl: "",
    docsUrl: "",
    icon: "bot",
    allowOverride: false,
    hooks: "none",
    keepPromptMode: null,
  };
}

export function draftFromInput(input: AgentDefinitionInput): CustomAgentDraft {
  return {
    name: input.name,
    id: input.id,
    idEdited: true,
    nameEdited: true,
    versionEdited: true,
    binariesText: input.binaries.join(", "),
    versionCmdText: input.version_cmd.join(" "),
    promptMode: (["arg", "stdin", "type"].includes(input.prompt_mode) ? input.prompt_mode : "arg") as PromptModeChoice,
    modelFlag: input.model_flag ?? "",
    resumeText: input.resume.join(" "),
    yoloFlagsText: input.yolo_flags.join(" "),
    readyPattern: input.ready_pattern ?? "",
    installUrl: input.install_url,
    docsUrl: input.docs_url,
    icon: input.icon || "bot",
    allowOverride: false,
    hooks: input.hooks || "none",
    keepPromptMode: ["arg", "stdin", "type"].includes(input.prompt_mode) ? null : input.prompt_mode,
  };
}

/** "my-agent_cli" → "My Agent Cli": a readable name from a command. */
export function nameFromCommand(command: string): string {
  return command
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * The wizard's first step: the user types the command that starts the agent. Until edited by hand, the name, the id
 * and the version command follow it ("aider" → "Aider", "aider", "aider --version").
 */
export function applyCommand(draft: CustomAgentDraft, text: string): CustomAgentDraft {
  const first = parseBinaries(text)[0] ?? "";
  const name = draft.nameEdited ? draft.name : nameFromCommand(first);
  return {
    ...draft,
    binariesText: text,
    name,
    id: draft.idEdited ? draft.id : deriveId(name),
    versionCmdText: draft.versionEdited ? draft.versionCmdText : first ? `${first} --version` : "",
  };
}

/** The wizard's steps, in order. */
export const WIZARD_STEPS = ["command", "name", "prompt"] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

/** Fields that live under "More options" on the last step. */
const MORE_FIELDS: ReadonlySet<string> = new Set([
  "id",
  "versionCmdText",
  "modelFlag",
  "resumeText",
  "readyPattern",
  "installUrl",
  "docsUrl",
  "icon",
]);

/** Where the first error is: the step to show, and whether "More options" must open to reveal it. */
export function errorPlace(errors: DraftErrors): { step: WizardStep; more: boolean } | null {
  if (errors.binariesText) return { step: "command", more: false };
  if (errors.name) return { step: "name", more: false };
  const more = Object.keys(errors).some((key) => MORE_FIELDS.has(key) && errors[key as keyof DraftErrors]);
  if (more) return { step: "prompt", more: true };
  return Object.values(errors).some(Boolean) ? { step: "prompt", more: false } : null;
}

/** Comma- or whitespace-separated binary names, trimmed and deduplicated. */
export function parseBinaries(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,]+/)
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ];
}

function parseFlags(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/** Validates the draft into per-field errors; an empty object means the draft can be saved. */
export function validateDraft(draft: CustomAgentDraft, bundledIds: ReadonlySet<string>): DraftErrors {
  const errors: DraftErrors = {};
  if (draft.name.trim() === "") errors.name = "agents.custom.error.name";
  if (!ID_PATTERN.test(draft.id)) errors.id = "agents.custom.error.id";
  else if (bundledIds.has(draft.id) && !draft.allowOverride) errors.id = "agents.custom.error.bundled";
  if (parseBinaries(draft.binariesText).length === 0) errors.binariesText = "agents.custom.error.binaries";
  const version = parseArgs(draft.versionCmdText);
  if (version.error !== null || version.args.length === 0) errors.versionCmdText = "agents.custom.error.versionCmd";
  if (draft.readyPattern.trim() !== "") {
    try {
      new RegExp(draft.readyPattern);
    } catch {
      errors.readyPattern = "agents.custom.error.readyPattern";
    }
  }
  if (draft.resumeText.trim() !== "") {
    const resume = parseArgs(draft.resumeText);
    // The first word is the executable; the rest are args that may only use {external_session_id}.
    const badTemplate = resume.args.slice(1).some((arg) => /[{}]/.test(arg.replaceAll("{external_session_id}", "")));
    if (resume.error !== null || resume.args.length === 0) errors.resumeText = "agents.custom.error.resume";
    else if (badTemplate) errors.resumeText = "agents.custom.error.resumeTemplate";
  }
  return errors;
}

/** The save payload; blanks get the same defaults the backend documents (binary name, "https://"). */
export function inputFromDraft(draft: CustomAgentDraft): AgentDefinitionInput {
  const binaries = parseBinaries(draft.binariesText);
  const version = parseArgs(draft.versionCmdText);
  const resume = parseArgs(draft.resumeText);
  return {
    id: draft.id.trim(),
    name: draft.name.trim(),
    binaries,
    version_cmd: version.args,
    prompt_mode: draft.keepPromptMode ?? draft.promptMode,
    model_flag: draft.modelFlag.trim() || null,
    resume: resume.args,
    yolo_flags: parseFlags(draft.yoloFlagsText),
    hooks: draft.hooks,
    ready_pattern: draft.readyPattern.trim() || null,
    install_url: draft.installUrl.trim() || binaries[0] || draft.name.trim(),
    docs_url: draft.docsUrl.trim() || "https://",
    icon: draft.icon || "bot",
    allow_override: draft.allowOverride,
  };
}

/** Arguments for the Test button: the entered binaries and the parsed version command. */
export function testArgs(draft: CustomAgentDraft): { binaries: string[]; versionCmd: string[] } {
  return { binaries: parseBinaries(draft.binariesText), versionCmd: parseArgs(draft.versionCmdText).args };
}
