import {
  StudioParams,
  type EnvironmentId,
  type StudioModel,
  type StudioConnection,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { billingKey } from "@t3tools/shared/studio/credits";
import { paramProblem } from "@t3tools/shared/studio/models";
import { useLocalStorage } from "../../hooks/useLocalStorage";

const Preference = Schema.NullOr(
  Schema.Struct({ payer: Schema.String, modelId: Schema.String, params: StudioParams }),
);
export type VideoPreference = typeof Preference.Type;
export type VideoDefault = { model: StudioModel; params: StudioParams };
export function useVideoPreference(id: EnvironmentId) {
  return useLocalStorage("fieldwork:video:v1:" + id, null, Preference);
}
export function videoDefault(
  pref: VideoPreference,
  accounts: readonly StudioConnection[] = [],
  models: readonly StudioModel[] = [],
): VideoDefault | undefined {
  if (!pref) return;
  const connection = accounts.find(
    (a) => a.mode === "live" && a.status === "connected" && billingKey(a) === pref.payer,
  );
  if (!connection) return;
  const model = models.find(
    (m) => m.connectionId === connection.id && m.id === pref.modelId && m.task === "video",
  );
  if (!model || paramProblem(model, pref.params)) return;
  return { model, params: pref.params };
}
