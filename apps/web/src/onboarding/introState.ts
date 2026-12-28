import type { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../hooks/useLocalStorage";

export const INTRO_STEPS = ["welcome", "studio", "agents", "accounts", "start"] as const;
export type IntroStep = (typeof INTRO_STEPS)[number];
export const isIntroStep = (value: unknown): value is IntroStep =>
  INTRO_STEPS.some((step) => step === value);

const Saved = Schema.NullOr(Schema.Literals(INTRO_STEPS));

/** Where someone left the introduction on this computer. Null before it starts and once it is finished. */
export const useIntroStep = (environmentId: EnvironmentId) =>
  useLocalStorage<IntroStep | null, IntroStep | null>(
    "fieldwork:intro-step:" + environmentId,
    null,
    Saved,
  );
