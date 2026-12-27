import { cloudServices, serviceNames } from "@t3tools/client-runtime/studio-files";
import type { StudioVersion, StudioCommand, StudioCommandResult } from "@t3tools/contracts";
import { fileIdOf } from "@t3tools/shared/studio/clientReview";
import { useGT } from "gt-react";
import { CheckCircle2Icon, CloudUploadIcon } from "lucide-react";
import { useState } from "react";
import { formatBytes } from "../../lib/formatBytes";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { DialogFooter, DialogPanel } from "../ui/dialog";
import { Choice } from "./Choice";
import { FileMark, FileConnect } from "./FileConnect";
import { Activity } from "./StudioLoading";
import { type Session, useStudioCommands } from "./useStudio";

type FileKind = Extract<StudioCommand, { type: "files.prepare" }>["file"];
type Cloud = (typeof cloudServices)[number];
export default function FileDelivery({
  session,
  version,
  packageSha256,
  working,
  work,
  close,
}: {
  session: Session;
  version: StudioVersion;
  packageSha256: string | undefined;
  working: boolean;
  work: (b: boolean) => void;
  close: () => void;
}) {
  const gt = useGT();
  const { environmentId, campaign } = session;
  const commands = useStudioCommands(environmentId, campaign);
  const { run } = commands;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The client here is the company record.
  const { client: company } = campaign;
  const { data, error, refresh } = useEnvironmentQuery(
    serverEnvironment.studioFreshLook({
      environmentId,
      input: { type: "files.list", clientId: company.id },
    }),
  );
  const [method, select] = useState<Cloud | null>(null);
  const [file, choose] = useState<FileKind>(packageSha256 ? "package" : "video");
  const [review, show] = useState<StudioCommandResult["transfer"]>();
  const [sent, receipt] = useState("");
  const service =
    method ??
    cloudServices.find((id) =>
      data?.fileAccounts?.some((a) => a.service === id && !a.needsSignIn),
    ) ??
    "drive";
  const account = data?.fileAccounts?.find((a) => a.service === service);
  const video = campaign.assets.find((a) => a.id === fileIdOf(version));
  const options: { id: FileKind; name: string }[] = [{ id: "video", name: gt`Video` }];
  if (video?.posterAssetId) options.push({ id: "cover", name: gt`Cover` });
  if (version.captions?.length && version.shotMapping !== "unverified")
    options.push(
      { id: "subtitles", name: gt`Subtitles (.srt)` },
      { id: "webvtt", name: gt`WebVTT` },
    );
  const submit = async () => {
    if (!account || working) return;
    work(true);
    const campaignId = campaign.id;
    if (review) {
      const response = await run({ type: "files.send", campaignId, ticket: review.ticket });
      if (response?.uploadedName) receipt(response.uploadedName);
      else {
        show(undefined);
        refresh();
      }
    } else {
      const response = await run({
        type: "files.prepare",
        campaignId,
        versionId: version.id,
        accountId: account.id,
        file,
        ...(packageSha256 ? { packageSha256 } : {}),
      });
      show(response?.transfer);
    }
    work(false);
  };
  const linked = !!account && !account.needsSignIn;
  const problem = error || commands.error;
  return (
    <>
      <DialogPanel>
        {review ? (
          <div className="grid gap-3 text-sm">
            <div className="flex min-w-0 items-center gap-3">
              {sent ? (
                <CheckCircle2Icon className="size-6 shrink-0 text-success" />
              ) : (
                <CloudUploadIcon className="size-6 shrink-0" />
              )}
              <div className="min-w-0">
                <p dir="auto" className="font-medium break-words select-text">
                  {sent || review.name}
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {formatBytes(review.bytes)}
                </p>
              </div>
            </div>
            <p className="break-words" role="status">
              {sent ? gt`Uploaded to ${{ destination: review.destination }}` : review.destination}
            </p>
            {!sent && packageSha256 ? (
              <p>{gt`Includes prepared clips, audio, credits and editing files. Original camera files stay on the host.`}</p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {sent
                ? gt`No sharing link was created.`
                : service === "drive"
                  ? gt`Creates a new file in My Drive. Existing files and sharing settings stay unchanged.`
                  : gt`Creates a new file in the connected Dropbox root. Matching names get a new suffix.`}
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {cloudServices.map((id) => (
                <Button
                  type="button"
                  key={id}
                  aria-pressed={service === id}
                  variant={service === id ? "secondary" : "ghost-muted"}
                  disabled={working}
                  onClick={() => {
                    commands.dismiss();
                    select(id);
                  }}
                >
                  <FileMark service={id} />
                  {serviceNames[id]}
                </Button>
              ))}
            </div>
            {!data && !error ? (
              <Activity />
            ) : !linked ? (
              <FileConnect
                key={service}
                service={service}
                account={account}
                clientId={company.id}
                run={run}
                error={commands.error}
                configured={data?.fileApps?.includes(service)}
                done={() => {
                  select(service);
                  refresh();
                }}
                cancel={close}
              />
            ) : (
              <div className="grid gap-2 text-sm">
                <span className="truncate text-muted-foreground" dir="auto">
                  {account.label}
                </span>
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t pt-3">
                  <bdi className="min-w-0 flex-1 truncate font-medium">{version.name}</bdi>
                  {packageSha256 ? (
                    gt`Editor.zip`
                  ) : (
                    <Choice<FileKind>
                      value={file}
                      label={gt`File`}
                      options={options}
                      onChange={choose}
                    />
                  )}
                </div>
              </div>
            )}
          </>
        )}
        {problem && (linked || error) ? (
          <p role="alert" className="text-sm text-destructive-foreground">
            {problem}
          </p>
        ) : null}
      </DialogPanel>
      {review || linked ? (
        <DialogFooter>
          {sent ? (
            <Button onClick={close}>{gt`Done`}</Button>
          ) : (
            <>
              <Button
                variant="outline"
                disabled={working}
                onClick={() => (review ? show(undefined) : close())}
              >
                {review ? gt`Back` : gt`Cancel`}
              </Button>
              <Button variant="send" disabled={working} onClick={() => void submit()}>
                {working ? <Activity /> : null}
                {review ? (working ? gt`Uploading…` : gt`Upload file`) : gt`Review upload`}
              </Button>
            </>
          )}
        </DialogFooter>
      ) : null}
    </>
  );
}
