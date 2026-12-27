import { FieldMark } from "../FieldworkDetails";
import type { EnvironmentId } from "@t3tools/contracts";
import { useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowRightIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { StudioLoading } from "./StudioLoading";
import { Spinner } from "../ui/spinner";
import { ProviderMark } from "./BrandLogo";
import { Choice } from "./Choice";
import type { useNewProject } from "./newProject";
import { useOpenProject } from "./openStudio";
import { CallCard } from "./ToolCards";
import { ConnectTools, ToolDeck } from "./ToolDeck";
import { useStudio } from "./useStudio";
import { useToolDeck } from "./useToolDeck";

type Projects = ReturnType<typeof useNewProject>;
const NEW = "";

/** The project's own tools. What is half filled in here is still there when the project opens. */
function ProjectTools({
  environmentId,
  campaignId,
}: {
  environmentId: EnvironmentId;
  campaignId: string;
}) {
  const gt = useGT();
  const open = useOpenProject(environmentId);
  const { session, error, loading, refresh } = useStudio(environmentId, { campaignId });
  const { deck, change } = useToolDeck(campaignId);
  const { draft } = deck;
  // What the open tool made last stays in view while its settings are being changed.
  const latest =
    draft &&
    session?.campaign.toolCalls?.findLast(
      (call) => call.accountId === draft.accountId && call.tool === draft.tool,
    );
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 text-sm">
      {error ? (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {session ? (
        <>
          {latest ? <CallCard session={session} call={latest} /> : null}
          <ToolDeck session={session} />
          <div className="flex justify-end border-t pt-3">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                change({ open: true });
                open(campaignId, { target: "canvas" });
              }}
            >
              {gt`Open project`}
              <ArrowRightIcon />
            </Button>
          </div>
        </>
      ) : loading && !error ? (
        <StudioLoading view="tools" label={gt`Loading`} />
      ) : (
        <div className="grid justify-items-center gap-3 py-6 text-muted-foreground">
          {error ? null : gt`This project is unavailable.`}
          <Button size="sm" variant="outline" onClick={refresh}>{gt`Retry`}</Button>
        </div>
      )}
    </div>
  );
}

/** Opens the connected accounts' own tools for one of the company's projects. */
export function AppsButton({
  projects,
  open,
  setOpen,
}: {
  projects: Projects;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const gt = useGT();
  const { environmentId, data, brands, company, opening, error } = projects;

  const [picked, pick] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [created, setCreated] = useState<{ id: string; name: string } | null>(null);
  // Connecting leaves for Settings, which this must not cover. It is still open on the way back.
  const here = useLocation({ select: ({ pathname }) => pathname.startsWith("/studio") });
  const accounts = (data?.connections ?? []).filter(
    (a) => a.mode === "live" && a.status === "connected",
  );
  const owned = (data?.campaigns ?? [])
    .filter((c) => (company ? c.clientId === company.id : brands.some((b) => b.id === c.clientId)))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  // A project just started may not be in the list yet.
  const targets = [
    ...(created && !owned.some((c) => c.id === created.id) ? [created] : []),
    ...owned.map((c) => ({ id: c.id, name: c.name })),
  ];
  const campaignId =
    picked === NEW ? NEW : (targets.find((c) => c.id === picked)?.id ?? targets[0]?.id ?? NEW);
  const start = async () => {
    const title = name.trim();
    if (opening || !title) return;
    const id = await projects.create({
      name: title,
      brief: "",
      files: [],
      brandId: company?.id ?? null,
      brandName: "",
    });
    if (!id) return;
    setCreated({ id, name: title });
    pick(id);
    setName("");
  };
  return (
    <>
      <Button size="sm" variant="ghost-muted" disabled={opening} onClick={() => setOpen(true)}>
        <FieldMark name="apps" />
        {gt`Apps`}
      </Button>
      <Dialog
        open={open && here}
        onOpenChange={(next) => {
          if (!opening) setOpen(next);
        }}
      >
        <DialogPopup
          data-studio-paper=""
          className={campaignId && accounts.length ? "max-w-4xl" : "max-w-xl"}
        >
          <DialogHeader>
            <DialogTitle>{gt`Apps`}</DialogTitle>
            <DialogDescription className={accounts.length && campaignId ? "sr-only" : undefined}>
              {accounts.length
                ? gt`Pick a tool to use with your project files. Review costs before running it.`
                : gt`Connect an account to use its tools here.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {accounts.length ? (
              <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
                {targets.length ? (
                  <div className="flex min-w-0 items-center gap-2 text-sm">
                    <span className="text-muted-foreground">{gt`Save results to`}</span>
                    <Choice
                      size="sm"
                      label={gt`Project`}
                      search={gt`Search projects`}
                      value={campaignId}
                      options={[...targets, { id: NEW, name: gt`New project` }]}
                      onChange={pick}
                    />
                  </div>
                ) : null}
                {campaignId ? (
                  <ProjectTools
                    key={campaignId}
                    environmentId={environmentId}
                    campaignId={campaignId}
                  />
                ) : (
                  <form
                    className="grid gap-4 text-sm"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void start();
                    }}
                  >
                    <ul aria-label={gt`Connected accounts`} className="grid gap-2">
                      {accounts.map((account) => (
                        <li key={account.id} className="flex min-w-0 items-center gap-2">
                          <ProviderMark provider={account.provider} className="size-5" />
                          <span className="min-w-0 truncate font-medium" dir="auto">
                            {account.label}
                          </span>
                          <span className="ms-auto shrink-0 text-muted-foreground tabular-nums">
                            {gt`${{ count: account.tools.length }} tools`}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <div className="flex items-center gap-2 border-t pt-4">
                      <span className="min-w-0 flex-1">
                        <Input
                          required
                          maxLength={64}
                          aria-label={gt`Project name`}
                          placeholder={gt`Project name`}
                          value={name}
                          disabled={opening}
                          onChange={(event) => setName(event.target.value)}
                        />
                      </span>
                      <Button type="submit" variant="send" disabled={opening || !name.trim()}>
                        {opening ? <Spinner size="sm" aria-hidden /> : null}
                        {gt`Create project`}
                      </Button>
                    </div>
                    {error ? (
                      <p role="alert" className="text-destructive-foreground">
                        {error}
                      </p>
                    ) : null}
                  </form>
                )}
              </div>
            ) : (
              <ConnectTools environmentId={environmentId} />
            )}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}
