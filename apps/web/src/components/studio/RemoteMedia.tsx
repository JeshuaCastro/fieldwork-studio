import type { StudioCredit, StudioVersion } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CloudUploadIcon, CopyIcon, ExternalLinkIcon, SearchIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import { Activity } from "./StudioLoading";
import type { CutEditor } from "./useCutEditor";
import type { Session } from "./useStudio";

const Finder = lazy(() => import("./FileFinder"));
const Delivery = lazy(() => import("./FileDelivery"));

export function CreditLine({ credit, copy = false }: { credit: StudioCredit; copy?: boolean }) {
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const gt = useGT();
  const source = credit.by ? credit.by + " · " + credit.source : credit.source;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
      <a
        className="inline-flex min-w-0 items-center gap-1 underline decoration-border underline-offset-4 hover:text-foreground"
        href={credit.page}
        target="_blank"
        rel="noreferrer"
      >
        <span className="truncate" dir="auto">
          {source}
        </span>
        <ExternalLinkIcon className="size-3 shrink-0" />
      </a>
      <a
        className="truncate underline decoration-border underline-offset-4 hover:text-foreground"
        href={credit.terms}
        target="_blank"
        rel="noreferrer"
        dir="auto"
      >
        {credit.license}
      </a>
      {copy ? (
        <Button
          size="xs"
          type="button"
          variant="ghost"
          onClick={() =>
            copyToClipboard(
              [credit.title, source, credit.page, credit.license, credit.terms].join("\n"),
            )
          }
        >
          <CopyIcon />
          {isCopied ? gt`Copied` : gt`Copy credit`}
        </Button>
      ) : null}
    </div>
  );
}

export function FindMedia({
  session,
  edit,
  imported,
}: {
  session: Session;
  edit?: CutEditor;
  imported?: () => void;
}) {
  const gt = useGT();
  const [open, show] = useState(false);
  const [working, work] = useState(false);
  if (!session.fileAccess) return null;
  return (
    <>
      <Button
        type="button"
        size={edit ? "sm" : "default"}
        variant="outline"
        disabled={session.busy || edit?.locked}
        onClick={() => {
          edit?.play(false);
          show(true);
        }}
      >
        <SearchIcon />
        {gt`Find media`}
      </Button>
      {open ? (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next && !working) show(false);
          }}
        >
          <DialogPopup data-studio-paper="" className="max-w-4xl" showCloseButton={!working}>
            <DialogHeader>
              <DialogTitle>{gt`Find media`}</DialogTitle>
            </DialogHeader>
            <Suspense
              fallback={
                <div className="p-6">
                  <Activity />
                </div>
              }
            >
              <Finder
                session={session}
                edit={edit}
                working={working}
                work={work}
                close={() => {
                  show(false);
                  imported?.();
                }}
              />
            </Suspense>
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}

export function UploadCut({
  session,
  version,
  packageSha256,
}: {
  session: Session;
  version: StudioVersion;
  packageSha256?: string;
}) {
  const gt = useGT();
  const [open, show] = useState(false);
  const [working, work] = useState(false);
  if (session.fileAccess !== "deliver") return null;
  return (
    <>
      <Button
        type="button"
        size={packageSha256 ? "sm" : "default"}
        variant="outline"
        disabled={session.busy}
        onClick={() => show(true)}
      >
        <CloudUploadIcon />
        {packageSha256 ? gt`Upload Editor.zip` : gt`Upload to cloud`}
      </Button>
      {open ? (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next && !working) show(false);
          }}
        >
          <DialogPopup data-studio-paper="" showCloseButton={!working}>
            <DialogHeader>
              <DialogTitle>{gt`Upload to cloud`}</DialogTitle>
            </DialogHeader>
            <Suspense
              fallback={
                <div className="p-6">
                  <Activity />
                </div>
              }
            >
              <Delivery
                session={session}
                version={version}
                packageSha256={packageSha256}
                working={working}
                work={work}
                close={() => show(false)}
              />
            </Suspense>
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}
