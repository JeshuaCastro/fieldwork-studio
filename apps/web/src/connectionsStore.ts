import type { EnvironmentId, StudioPostingChannel, StudioProvider } from "@t3tools/contracts";
import type { LinkedService } from "@t3tools/client-runtime/studio-files";
import { create } from "zustand";

/** One account, one group of them, or everything. */
export type ConnectTarget =
  | StudioProvider
  | StudioPostingChannel
  | "shopify"
  | "meta_ads"
  | LinkedService
  | "files"
  | "make"
  | "post"
  | "any";

interface Connecting {
  readonly environmentId: EnvironmentId;
  readonly to: ConnectTarget;
  /** Store access the person was just asked to allow. */
  readonly want?: "sales" | "files" | undefined;
}

/** Accounts connect in a dialog over whatever someone was doing. */
export const useConnectionsStore = create<{
  open: Connecting | null;
  show: (open: Connecting) => void;
  close: () => void;
}>((set) => ({
  open: null,
  show: (open) => set({ open }),
  close: () => set({ open: null }),
}));
