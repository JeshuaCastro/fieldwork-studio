import { useState } from "react";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import type { CastSlot } from "./CastPicker";
import { NewPerson } from "./NewPerson";
import { NewProduct } from "./NewProduct";
import { ProfileEditor } from "./ProfileEditor";
import type { Session } from "./useStudio";

/** Adds a person, product or place to the company, the short way first. */
export function MakeCast({
  session,
  slot,
  ready = true,
  close,
  added,
}: {
  session: Session;
  slot: Pick<CastSlot, "id" | "make" | "kinds">;
  /** The ready-made people are already on the page this was opened from. */
  ready?: boolean;
  close: () => void;
  added: (id: string, drawn?: boolean) => void;
}) {
  const [full, setFull] = useState(false);
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The client here is the current brand record.
  const { client: company } = session.campaign;
  const details = () => setFull(true);
  if (slot.id === "person" && !full)
    return (
      <NewPerson
        environmentId={session.environmentId}
        clientId={company.id}
        ready={ready}
        close={close}
        details={details}
        added={added}
      />
    );
  if (slot.id === "product" && !full)
    return <NewProduct session={session} close={close} details={details} added={added} />;
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup data-studio-paper="">
        <DialogHeader>
          <DialogTitle>{slot.make}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <ProfileEditor
            session={session}
            kind={slot.kinds[0] ?? "product"}
            onCancel={close}
            onSaved={added}
          />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
