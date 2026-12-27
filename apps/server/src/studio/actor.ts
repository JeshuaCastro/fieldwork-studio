import * as Context from "effect/Context";

/** Who a change is recorded as. The thread's agent goes through the same service as a person. */
export const StudioActor = Context.Reference<"person" | "assistant">(
  "fieldwork-studio/studio/StudioActor",
  {
    defaultValue: () => "person",
  },
);
