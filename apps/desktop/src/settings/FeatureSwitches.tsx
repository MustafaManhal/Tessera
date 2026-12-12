// Settings, Appearance, Features: parts of the app a person may not use, turned on or off here without a restart.
// Off hides their activity bar icon, palette entry and shortcut; turning one on brings them back.
import { Switch, t, type StringKey } from "@tessera/ui";
import { useId } from "react";
import { type Feature, FEATURES } from "../shell/shellPrefs";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { setFeature } from "../store/uiSlice";
import { PageParts } from "./PageParts";

const TEXT: Record<Feature, { label: StringKey; hint: StringKey }> = {
  board: { label: "features.board", hint: "features.boardHint" },
  prompts: { label: "features.prompts", hint: "features.promptsHint" },
  instantTasks: { label: "features.instantTasks", hint: "features.instantTasksHint" },
};

function FeatureRow({ feature }: { feature: Feature }) {
  const id = useId();
  const dispatch = useAppDispatch();
  const on = useAppSelector((state) => state.ui.shell.features[feature]);
  return (
    <div
      className="flex items-center justify-between gap-4 border-b border-border py-4"
      data-setting={`feature.${feature}`}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <label htmlFor={id} className="text-base font-medium">
          {t(TEXT[feature].label)}
        </label>
        <p className="text-sm text-muted">{t(TEXT[feature].hint)}</p>
      </div>
      <Switch id={id} checked={on} onCheckedChange={(next) => dispatch(setFeature({ feature, on: next }))} />
    </div>
  );
}

export function FeatureSwitches() {
  return (
    <PageParts.Card title={t("features.title")} lede={t("features.lede")} data-setting="features">
      {FEATURES.map((feature) => (
        <FeatureRow key={feature} feature={feature} />
      ))}
    </PageParts.Card>
  );
}
