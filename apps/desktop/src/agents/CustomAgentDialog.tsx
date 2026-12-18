// The custom-agent wizard (FR-34), in three steps like New task:
//   1. Command: what the user types to start the agent. Tessera looks for it on the PATH while they type.
//   2. Name: filled in from the command ("aider" → "Aider"), with the logo it will show.
//   3. Prompt: how a task's prompt reaches the agent, in plain words, plus the optional skip-permissions flags.
//      Everything else (id, version command, model flag, resume, ready pattern, URLs, icon) waits under
//      "More options", already filled with defaults.
// Save works from any step; a field with an error brings its step (and "More options") forward. Save writes the
// definition through `agentDefinitionSave`.
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Icons,
  Input,
  Select,
  Switch,
  t,
  type StringKey,
} from "@tessera/ui";
import { useEffect, useRef, useState } from "react";
import { Field } from "../projects/dialogs/Field";
import { AgentLogo } from "./AgentLogo";
import { agentsErrorMessage } from "./errors";
import { agentsClient } from "./service";
import {
  applyCommand,
  deriveId,
  draftFromInput,
  emptyDraft,
  errorPlace,
  inputFromDraft,
  testArgs,
  validateDraft,
  WIZARD_STEPS,
  type CustomAgentDraft,
  type DraftErrors,
  type PromptModeChoice,
  type WizardStep,
} from "./customAgent";
import type { AgentDefinitionInput, AgentDefinitionTest } from "./types";

const ICONS = ["bot", "terminal", "code", "message-square", "zap", "moon", "sparkles", "git-branch"] as const;
const PROMPT_MODES: PromptModeChoice[] = ["arg", "type", "stdin"];
const STEP_LABEL: Record<WizardStep, StringKey> = {
  command: "agents.custom.step.command",
  name: "agents.custom.step.name",
  prompt: "agents.custom.step.prompt",
};
const STEP_HINT: Record<WizardStep, StringKey> = {
  command: "agents.custom.stepCommandHint",
  name: "agents.custom.stepNameHint",
  prompt: "agents.custom.stepPromptHint",
};
/** How long typing must pause before the command is looked up. */
const CHECK_DELAY_MS = 400;

export function CustomAgentDialog({
  open,
  editId,
  bundledIds,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** Set in edit mode: the dialog loads the stored definition itself. */
  editId: string | null;
  bundledIds: ReadonlySet<string>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const client = agentsClient();
  const [draft, setDraft] = useState<CustomAgentDraft>(emptyDraft);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"load" | "save" | null>(null);
  const [step, setStep] = useState<WizardStep>("command");
  const [more, setMore] = useState(false);
  const [checking, setChecking] = useState(false);
  const [test, setTest] = useState<AgentDefinitionTest | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const checkRun = useRef(0);
  const stepIndex = WIZARD_STEPS.indexOf(step);
  const last = stepIndex === WIZARD_STEPS.length - 1;

  // Load once per open/edit; the command-derived fields only apply to new agents.
  // `bundledIds` changes with every catalog reload (a rescan in the background): that must not reset the form.
  // biome-ignore lint/correctness/useExhaustiveDependencies: load once per opening.
  useEffect(() => {
    if (!open) return;
    setErrors({});
    setFormError(null);
    setTest(null);
    setTestError(null);
    setStep("command");
    setMore(false);
    if (editId === null) {
      setDraft(emptyDraft());
      return;
    }
    setBusy("load");
    client
      .agentDefinitionGet(editId)
      // Editing a bundled agent saves an override of it: the Edit button is the consent.
      .then((input: AgentDefinitionInput) =>
        setDraft({ ...draftFromInput(input), allowOverride: bundledIds.has(input.id) }),
      )
      .catch((cause) => setFormError(agentsErrorMessage(cause)))
      .finally(() => setBusy(null));
  }, [open, editId, client]);

  const check = async () => {
    const args = testArgs(draft);
    const run = ++checkRun.current;
    if (args.binaries.length === 0) {
      setTest(null);
      setTestError(null);
      setChecking(false);
      return;
    }
    setChecking(true);
    setTestError(null);
    try {
      const result = await client.agentDefinitionTest(args.binaries, args.versionCmd);
      if (run === checkRun.current) setTest(result);
    } catch (cause) {
      if (run === checkRun.current) {
        setTest(null);
        setTestError(agentsErrorMessage(cause));
      }
    } finally {
      if (run === checkRun.current) setChecking(false);
    }
  };

  // Look the command up while the user types (after a short pause), so the first step answers "is it installed?".
  // biome-ignore lint/correctness/useExhaustiveDependencies: the command text and version command are the triggers.
  useEffect(() => {
    if (!open || busy === "load") return;
    const timer = setTimeout(() => void check(), CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [open, busy, draft.binariesText, draft.versionCmdText]);

  const isBundledId = bundledIds.has(draft.id);
  const err = (key: keyof CustomAgentDraft) => (errors[key] ? t(errors[key] as StringKey) : null);
  const set = <K extends keyof CustomAgentDraft>(key: K, value: CustomAgentDraft[K]) => {
    // Picking a prompt mode replaces one the dialog could not show.
    setDraft((current) => ({ ...current, [key]: value, ...(key === "promptMode" ? { keepPromptMode: null } : {}) }));
    setErrors((current) => ({ ...current, [key]: undefined }));
    setFormError(null);
  };

  const save = async () => {
    if (busy) return;
    const found = validateDraft(draft, bundledIds);
    setErrors(found);
    const place = errorPlace(found);
    if (place) {
      setStep(place.step);
      if (place.more) setMore(true);
      setFormError(t("agents.custom.error.form"));
      return;
    }
    setBusy("save");
    setFormError(null);
    try {
      await client.agentDefinitionSave(inputFromDraft(draft));
      onSaved();
      onClose();
    } catch (cause) {
      setFormError(agentsErrorMessage(cause));
      setBusy(null);
    }
  };

  const next = () => {
    if (step === "command" && testArgs(draft).binaries.length === 0) {
      setErrors((current) => ({ ...current, binariesText: "agents.custom.error.binaries" }));
      return;
    }
    if (step === "name" && draft.name.trim() === "") {
      setErrors((current) => ({ ...current, name: "agents.custom.error.name" }));
      return;
    }
    setStep(WIZARD_STEPS[Math.min(stepIndex + 1, WIZARD_STEPS.length - 1)] ?? "prompt");
  };

  const title = editId ? t("agents.custom.title.edit", { name: draft.name || editId }) : t("agents.custom.title.new");

  return (
    <Dialog open={open} onOpenChange={(next) => !next && busy === null && onClose()}>
      <DialogContent
        data-custom-agent-dialog
        className="max-h-[85vh] overflow-y-auto sm:max-w-xl"
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && busy === null) {
            event.preventDefault();
            void save();
          }
        }}
      >
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{t(STEP_HINT[step])}</DialogDescription>

        <ol className="m-0 flex list-none gap-1 p-0" aria-label={t("agents.custom.steps")} data-agent-steps>
          {WIZARD_STEPS.map((entry, index) => (
            <li key={entry} className="min-w-0 flex-1">
              <button
                type="button"
                data-agent-step={entry}
                aria-current={entry === step ? "step" : undefined}
                disabled={busy !== null}
                onClick={() => setStep(entry)}
                className={`flex w-full min-w-0 cursor-pointer flex-col gap-1 border-0 bg-transparent p-0 text-left text-xs ${
                  entry === step ? "text-fg" : "text-muted hover:text-fg"
                }`}
              >
                <span
                  aria-hidden
                  className={`h-1 w-full rounded-full ${index <= stepIndex ? "bg-accent" : "bg-surface-3"}`}
                />
                <span className="truncate">
                  {t("newTask.stepNumber", { number: index + 1 })} {t(STEP_LABEL[entry])}
                </span>
              </button>
            </li>
          ))}
        </ol>

        <div className="flex flex-col gap-4" data-agent-step-body={step}>
          {step === "command" && (
            <>
              <Field
                label={t("agents.custom.field.command")}
                hint={t("agents.custom.field.commandHint")}
                error={err("binariesText")}
              >
                {({ id, describedBy }) => (
                  <Input
                    id={id}
                    autoFocus
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    className="font-mono"
                    value={draft.binariesText}
                    invalid={!!errors.binariesText}
                    aria-describedby={describedBy}
                    placeholder={t("agents.custom.field.commandPlaceholder")}
                    onChange={(event) => {
                      const text = event.target.value;
                      setDraft((current) => applyCommand(current, text));
                      setErrors((current) => ({ ...current, binariesText: undefined, name: undefined }));
                      setFormError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
                        event.preventDefault();
                        next();
                      }
                    }}
                  />
                )}
              </Field>
              <CommandCheck
                checking={checking}
                test={test}
                error={testError}
                empty={testArgs(draft).binaries.length === 0}
                onCheck={() => void check()}
              />
            </>
          )}

          {step === "name" && (
            <>
              <Field label={t("agents.custom.field.name")} hint={t("agents.custom.field.nameHint")} error={err("name")}>
                {({ id, describedBy }) => (
                  <div className="flex items-center gap-2">
                    <AgentLogo agent={draft.id || "custom"} name={draft.name || "?"} size={28} />
                    <Input
                      id={id}
                      autoFocus
                      value={draft.name}
                      invalid={!!errors.name}
                      aria-describedby={describedBy}
                      placeholder={t("agents.custom.field.namePlaceholder")}
                      onChange={(event) => {
                        const name = event.target.value;
                        setDraft((current) => ({
                          ...current,
                          name,
                          nameEdited: true,
                          id: current.idEdited ? current.id : deriveId(name),
                        }));
                        setErrors((current) => ({ ...current, name: undefined, id: undefined }));
                        setFormError(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
                          event.preventDefault();
                          next();
                        }
                      }}
                    />
                  </div>
                )}
              </Field>
            </>
          )}

          {step === "prompt" && (
            <>
              <fieldset className="m-0 flex flex-col gap-2 border-0 p-0" data-prompt-modes>
                <legend className="mb-1.5 p-0 text-sm font-medium">{t("agents.custom.field.promptMode")}</legend>
                {PROMPT_MODES.map((mode) => {
                  const checked = draft.promptMode === mode;
                  return (
                    <label
                      key={mode}
                      data-prompt-mode={mode}
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-md border p-3",
                        checked ? "border-accent-ink bg-accent-soft" : "border-border hover:bg-surface-2",
                      )}
                    >
                      <input
                        type="radio"
                        name="prompt-mode"
                        value={mode}
                        checked={checked}
                        onChange={() => set("promptMode", mode)}
                        className="mt-1 accent-[var(--color-accent)]"
                      />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-sm font-medium">
                          {t(`agents.custom.promptMode.${mode}` as StringKey)}
                          {mode === "arg" && (
                            <span className="ms-2 text-xs font-normal text-muted">
                              {t("agents.custom.promptMode.usual")}
                            </span>
                          )}
                        </span>
                        <span className="text-xs text-muted">
                          {t(`agents.custom.promptMode.${mode}Hint` as StringKey)}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </fieldset>

              <Field
                label={t("agents.custom.field.yoloFlags")}
                hint={t("agents.custom.field.yoloFlagsHint")}
                error={err("yoloFlagsText")}
              >
                {({ id, describedBy }) => (
                  <Input
                    id={id}
                    spellCheck={false}
                    className="font-mono"
                    value={draft.yoloFlagsText}
                    aria-describedby={describedBy}
                    placeholder="--yes-always"
                    onChange={(event) => set("yoloFlagsText", event.target.value)}
                  />
                )}
              </Field>

              <div className="rounded-md border border-border" data-agent-more>
                <button
                  type="button"
                  aria-expanded={more}
                  onClick={() => setMore((on) => !on)}
                  className="flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3 py-2 text-start text-sm font-medium text-fg"
                  data-agent-more-toggle
                >
                  {more ? <Icons.ChevronDown size={14} aria-hidden /> : <Icons.ChevronRight size={14} aria-hidden />}
                  {t("agents.custom.more")}
                  <span className="ms-auto text-xs font-normal text-muted">{t("agents.custom.moreHint")}</span>
                </button>
                {more && (
                  <div className="flex flex-col gap-3 border-t border-border p-3">
                    <MoreOptions
                      draft={draft}
                      errors={errors}
                      set={set}
                      edit={(key, update) => {
                        setDraft(update);
                        setErrors((current) => ({ ...current, [key]: undefined }));
                        setFormError(null);
                      }}
                      err={err}
                    />
                    {isBundledId && (
                      <div className="flex items-start gap-2 rounded-md bg-st-error-tint p-2 text-sm" data-bundled-id>
                        <Icons.TriangleAlert size={16} className="mt-0.5 shrink-0 text-st-error" aria-hidden />
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <p>{t("agents.custom.override")}</p>
                          <Switch
                            checked={draft.allowOverride}
                            onCheckedChange={(checked) => set("allowOverride", checked)}
                            aria-label={t("agents.custom.override")}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          {formError && (
            <p
              role="alert"
              data-form-error
              className="rounded-md border border-border bg-st-error-tint px-3 py-2 text-sm"
            >
              {formError}
            </p>
          )}
        </div>

        <DialogFooter className="justify-between">
          <Button variant="ghost" disabled={busy !== null} onClick={onClose}>
            {t("agents.custom.cancel")}
          </Button>
          <div className="flex flex-wrap justify-end gap-2">
            {stepIndex > 0 && (
              <Button
                icon={Icons.ArrowLeft}
                disabled={busy !== null}
                onClick={() => setStep(WIZARD_STEPS[stepIndex - 1] ?? "command")}
                data-agent-back
              >
                {t("agents.custom.back")}
              </Button>
            )}
            {(last || editId !== null) && (
              <Button
                variant={last ? "primary" : "secondary"}
                icon={busy === "save" ? Icons.LoaderCircle : Icons.Check}
                disabled={busy !== null}
                onClick={() => void save()}
              >
                {busy === "save" ? t("agents.custom.saving") : t("agents.custom.save")}
              </Button>
            )}
            {!last && (
              <Button variant="primary" icon={Icons.ArrowRight} disabled={busy !== null} onClick={next} data-agent-next>
                {t("agents.custom.next")}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The first step's answer: found (with the path and version), not found yet, or looking. */
function CommandCheck({
  checking,
  test,
  error,
  empty,
  onCheck,
}: {
  checking: boolean;
  test: AgentDefinitionTest | null;
  error: string | null;
  empty: boolean;
  onCheck: () => void;
}) {
  if (empty) return null;
  const found = test?.found === true;
  return (
    <div
      className={cn(
        "flex items-start gap-2.5 rounded-md border p-3 text-sm",
        found ? "border-st-done/40 bg-st-done-tint" : "border-border bg-surface-2",
      )}
      data-definition-test
      aria-live="polite"
    >
      {checking ? (
        <Icons.LoaderCircle size={16} className="mt-0.5 shrink-0 animate-spin text-muted" aria-hidden />
      ) : found ? (
        <Icons.CircleCheck size={16} className="mt-0.5 shrink-0 text-st-done" aria-hidden />
      ) : (
        <Icons.CircleAlert size={16} className="mt-0.5 shrink-0 text-muted" aria-hidden />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {checking && !test ? (
          <span className="text-muted">{t("agents.custom.testing")}</span>
        ) : error ? (
          <span role="alert" className="text-st-error">
            {t("agents.custom.testError", { message: error })}
          </span>
        ) : test ? (
          <>
            <span data-test-result={found ? "found" : "missing"} className="break-all">
              {found
                ? test.version
                  ? t("agents.custom.testFound", { path: test.binary_path ?? "", version: test.version })
                  : t("agents.custom.testFoundNoVersion", { path: test.binary_path ?? "" })
                : t("agents.custom.testMissing")}
            </span>
            {!found && <span className="text-xs text-muted">{t("agents.custom.testMissingLater")}</span>}
          </>
        ) : null}
      </div>
      <Button size="sm" variant="ghost" icon={Icons.RefreshCw} disabled={checking} onClick={onCheck}>
        {t("agents.custom.test")}
      </Button>
    </div>
  );
}

/** "More options": the fields most agents never need, filled with defaults. */
function MoreOptions({
  draft,
  errors,
  set,
  edit,
  err,
}: {
  draft: CustomAgentDraft;
  errors: DraftErrors;
  set: <K extends keyof CustomAgentDraft>(key: K, value: CustomAgentDraft[K]) => void;
  /** A change that also sets an "edited" flag; clears the field's error. */
  edit: (key: keyof CustomAgentDraft, update: (current: CustomAgentDraft) => CustomAgentDraft) => void;
  err: (key: keyof CustomAgentDraft) => string | null;
}) {
  return (
    <>
      <Field label={t("agents.custom.field.id")} hint={t("agents.custom.field.idHint")} error={err("id")}>
        {({ id, describedBy }) => (
          <Input
            id={id}
            value={draft.id}
            invalid={!!errors.id}
            aria-describedby={describedBy}
            onChange={(event) => {
              const value = event.target.value.toLowerCase();
              edit("id", (current) => ({ ...current, id: value, idEdited: true }));
            }}
          />
        )}
      </Field>

      <Field
        label={t("agents.custom.field.versionCmd")}
        hint={t("agents.custom.field.versionCmdHint")}
        error={err("versionCmdText")}
      >
        {({ id, describedBy }) => (
          <Input
            id={id}
            className="font-mono"
            value={draft.versionCmdText}
            invalid={!!errors.versionCmdText}
            aria-describedby={describedBy}
            onChange={(event) => {
              const value = event.target.value;
              edit("versionCmdText", (current) => ({ ...current, versionCmdText: value, versionEdited: true }));
            }}
          />
        )}
      </Field>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field
          label={t("agents.custom.field.modelFlag")}
          hint={t("agents.custom.field.modelFlagHint")}
          error={err("modelFlag")}
        >
          {({ id, describedBy }) => (
            <Input
              id={id}
              className="font-mono"
              value={draft.modelFlag}
              aria-describedby={describedBy}
              placeholder="--model"
              onChange={(e) => set("modelFlag", e.target.value)}
            />
          )}
        </Field>
        <Field label={t("agents.custom.field.icon")}>
          {() => (
            <Select
              aria-label={t("agents.custom.field.icon")}
              value={draft.icon}
              onValueChange={(value) => set("icon", value)}
              options={ICONS.map((icon) => ({ value: icon, label: icon }))}
            />
          )}
        </Field>
      </div>

      <Field
        label={t("agents.custom.field.resume")}
        hint={t("agents.custom.field.resumeHint")}
        error={err("resumeText")}
      >
        {({ id, describedBy }) => (
          <Input
            id={id}
            className="font-mono"
            value={draft.resumeText}
            invalid={!!errors.resumeText}
            aria-describedby={describedBy}
            placeholder="mycli --resume {external_session_id}"
            onChange={(event) => set("resumeText", event.target.value)}
          />
        )}
      </Field>

      <Field
        label={t("agents.custom.field.readyPattern")}
        hint={t("agents.custom.field.readyPatternHint")}
        error={err("readyPattern")}
      >
        {({ id, describedBy }) => (
          <Input
            id={id}
            className="font-mono"
            value={draft.readyPattern}
            invalid={!!errors.readyPattern}
            aria-describedby={describedBy}
            placeholder="ready> $"
            onChange={(event) => set("readyPattern", event.target.value)}
          />
        )}
      </Field>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t("agents.custom.field.installUrl")}>
          {({ id }) => (
            <Input
              id={id}
              value={draft.installUrl}
              placeholder={draft.binariesText.split(/[\s,]+/)[0] ?? ""}
              onChange={(e) => set("installUrl", e.target.value)}
            />
          )}
        </Field>
        <Field label={t("agents.custom.field.docsUrl")}>
          {({ id }) => (
            <Input
              id={id}
              value={draft.docsUrl}
              placeholder="https://"
              onChange={(e) => set("docsUrl", e.target.value)}
            />
          )}
        </Field>
      </div>
    </>
  );
}
