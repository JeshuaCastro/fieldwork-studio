import type { StudioRights } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Input } from "../ui/input";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";

export interface RightsDraft {
  status: StudioRights["status"];
  note: string;
  expires: string;
}

export const draftOf = (rights: StudioRights | undefined): RightsDraft => ({
  status: rights?.status ?? "unknown",
  note: rights?.note ?? "",
  expires: rights?.expiresAt?.slice(0, 10) ?? "",
});

export const rightsOf = (draft: RightsDraft, previous: StudioRights | undefined): StudioRights => ({
  status: draft.status,
  note: draft.note.trim(),
  expiresAt: !draft.expires
    ? null
    : previous?.expiresAt?.slice(0, 10) === draft.expires
      ? previous.expiresAt
      : draft.expires + "T23:59:59.999Z",
});

/** May we use this? Yes needs a line of proof. */
export function RightsFields({
  value,
  onChange,
}: {
  value: RightsDraft;
  onChange: (next: RightsDraft) => void;
}) {
  const gt = useGT();
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        {gt`Permission to use`}
        <ToggleGroup
          aria-label={gt`Permission to use`}
          value={[value.status === "pending" ? "unknown" : value.status]}
          onValueChange={([next]) => {
            const status = (["cleared", "restricted", "unknown"] as const).find((s) => s === next);
            if (status) onChange({ ...value, status });
          }}
        >
          <ToggleGroupItem value="cleared">{gt`Yes`}</ToggleGroupItem>
          <ToggleGroupItem value="restricted">{gt`No`}</ToggleGroupItem>
          <ToggleGroupItem value="unknown">{gt`Not sure`}</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {value.status === "cleared" ? (
        <div className="flex gap-2">
          <Input
            required
            aria-label={gt`License or who said yes`}
            placeholder={gt`License or who said yes`}
            value={value.note}
            onChange={(e) => onChange({ ...value, note: e.target.value })}
          />
          <span className="w-40 shrink-0">
            <Input
              type="date"
              aria-label={gt`Until`}
              title={gt`Until`}
              value={value.expires}
              onChange={(e) => onChange({ ...value, expires: e.target.value })}
            />
          </span>
        </div>
      ) : null}
    </div>
  );
}
