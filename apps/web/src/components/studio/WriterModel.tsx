import {
  ProviderInstanceId,
  type EnvironmentId,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { pickModelSelection } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import {
  getTextGenerationModelOptionsByInstance,
  resolveAppModelSelectionState,
} from "../../modelSelection";
import { useEnvironmentProviders } from "../../state/environments";
import { useTextGenerationTargets } from "../../textGenerators";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";

const NONE: ReadonlyArray<ServerProvider> = [];
const Choice = Schema.NullOr(Schema.Struct({ instanceId: Schema.String, model: Schema.String }));

/** Who writes in Studio. Kept apart from the model that writes titles, which stays the default. */
export function useWriterModel(environmentId: EnvironmentId) {
  const settings = useEnvironmentSettings(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? NONE;
  const [choice, choose] = useLocalStorage<typeof Choice.Type, typeof Choice.Encoded>(
    `fieldwork:writer:${environmentId}`,
    null,
    Choice,
  );
  const chosen: ModelSelection | null = choice && {
    instanceId: ProviderInstanceId.make(choice.instanceId),
    model: choice.model,
  };
  const targets = useTextGenerationTargets({
    environmentId,
    settings,
    providers: providers.filter((provider) => provider.supportsTextGeneration !== false),
    projectId: null,
    selections: [settings.textGenerationModelSelection, chosen],
  });
  const entries = targets.entries.filter((entry) => entry.enabled && entry.isAvailable);
  const standard = resolveAppModelSelectionState(settings, targets.providers, targets.entries);
  // A provider that was removed or turned off gives the choice back to the default.
  const own =
    chosen && entries.some((entry) => entry.instanceId === chosen.instanceId)
      ? pickModelSelection(standard, chosen.instanceId, chosen.model)
      : null;
  const selection = own ?? standard;
  return {
    environmentId,
    entries,
    selection,
    /** Goes along with a request to write. */
    input: own ? { modelSelection: own } : {},
    options: getTextGenerationModelOptionsByInstance(
      settings,
      targets.providers,
      selection.instanceId,
      selection.model,
    ),
    choose: (instanceId: ProviderInstanceId, model: string) =>
      choose(
        instanceId === standard.instanceId && model === standard.model
          ? null
          : { instanceId, model },
      ),
  };
}

export function WriterModel({
  writer,
  disabled,
}: {
  writer: ReturnType<typeof useWriterModel>;
  disabled: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, entries, selection } = writer;
  if (entries.length === 0) return null;
  const configure = () => void navigate({ to: "/settings/providers", search: { environmentId } });
  return (
    <ProviderModelPicker
      environmentId={environmentId}
      size="xs"
      popupAlign="end"
      disabled={disabled}
      activeInstanceId={selection.instanceId}
      model={selection.model}
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={writer.options}
      triggerAriaLabel={gt`Model that writes the prompt`}
      onAddProvider={configure}
      onInstanceModelChange={writer.choose}
    />
  );
}
