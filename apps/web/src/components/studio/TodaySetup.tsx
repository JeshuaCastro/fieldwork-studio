import { useGT } from "gt-react";
import { ArrowRightIcon, CheckIcon, ScissorsIcon, XIcon } from "lucide-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useEnvironmentScope } from "../../state/session";
import { useIntroStep } from "../../onboarding/introState";
import { useWelcomeAgents } from "../../onboarding/useWelcomeAgents";
import { useNavigate } from "@tanstack/react-router";
import { CatalogAction } from "../store/CatalogAction";
import { useOpenProject } from "./openStudio";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useOpenStore } from "../store/openStore";
import { Button } from "../ui/button";
import { FieldworkNotice } from "../FieldworkNotice";
import { useConnect } from "./creativeAccounts";
import { IconAction } from "./IconAction";
import { NewPerson } from "./NewPerson";
import type { useNewProject } from "./newProject";
import styles from "./studio.module.css";

/** Whether the first steps are worth showing, and the way to put them away. */
export const useSetupHidden = (environmentId: string) =>
  useLocalStorage("fieldwork:setup-hidden:" + environmentId, false, Schema.Boolean);

/** From nothing to a first post. Each step finishes in a dialog over this page. */
export function TodaySetup({
  projects,
  hide,
  start,
}: {
  projects: ReturnType<typeof useNewProject>;
  hide: () => void;
  start: () => void;
}) {
  const gt = useGT();
  const { environmentId, company, data } = projects;
  const connect = useConnect(environmentId);
  const navigate = useNavigate();
  const [introStep] = useIntroStep(environmentId);
  const { readyCount } = useWelcomeAgents(environmentId);
  const openStore = useOpenStore();
  const canEdit = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const open = useOpenProject(environmentId);
  const editLocal = async () => {
    const date = new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const id = await projects.startEdit({
      name: gt`Edit · ${{ date }}`,
      brief: "",
      brandId: company?.id ?? null,
      files: [],
    });
    if (id) open(id, { view: "edit" });
  };
  const [casting, cast] = useState(false);
  const { data: found, refresh } = useEnvironmentQuery(
    company
      ? serverEnvironment.studioFreshLook({
          environmentId,
          input: { type: "client.cast", clientId: company.id },
        })
      : null,
  );
  const shop = data?.shops?.[0];
  const steps = [
    {
      id: "agent",
      done: readyCount > 0,
      title: gt`Connect an agent`,
      detail: gt`Use your Claude or ChatGPT plan to plan shots and work on your boards.`,
      action: gt`Choose an agent`,
      act: () => void navigate({ to: "/welcome", search: { step: "agents" } }),
    },
    {
      id: "store",
      done: !!shop,
      title: gt`Connect your store`,
      detail: gt`Bring in your products, and see what each video sells.`,
      action: gt`Connect Shopify`,
      act: () => connect("shopify"),
    },
    {
      id: "make",
      done: !!data?.connections.some((a) => a.mode === "live" && a.status === "connected"),
      title: gt`Connect a video account`,
      detail: gt`Higgsfield, Fuser and others make the videos, with credits you already have.`,
      action: gt`Choose an account`,
      act: () => connect("make"),
    },
    {
      id: "person",
      done: !!found?.cast?.characters.some((c) => c.kind === "actor" || c.kind === "character"),
      title: gt`Add someone to be in them`,
      detail: gt`Use a photo, or describe a person who does not exist.`,
      action: gt`Add a person`,
      act: () => cast(true),
    },
    {
      id: "video",
      done: !!data?.campaigns.some((c) => c.versions > 0 || (c.recentAssetIds?.length ?? 0) > 0),
      title: gt`Make a first video`,
      detail: shop
        ? gt`Pick a product and Fieldwork writes several openings to test.`
        : gt`Describe it, or start from a picture.`,
      action: shop ? gt`Pick a product` : gt`Open Studio`,
      act: shop ? () => openStore() : start,
    },
    {
      id: "post",
      done: !!data?.channels?.length,
      title: gt`Connect where you post`,
      detail: gt`Post to TikTok, Instagram, Facebook and YouTube from here, and count the views.`,
      action: gt`Choose a profile`,
      act: () => connect("post"),
    },
  ];
  const next = steps.find((step) => !step.done);
  if (!next) return null;
  const done = steps.filter((step) => step.done).length;
  return (
    <section
      aria-label={gt`Get set up`}
      className={cn(styles.feature, styles.welcome, "rounded-3xl border p-3")}
    >
      <div className="flex items-center gap-3 ps-3">
        <h2 className="text-lg font-semibold tracking-tight">{gt`Start a project`}</h2>
        <span className="ms-auto flex items-center gap-1">
          {introStep ? (
            <Button
              size="sm"
              variant="ghost-muted"
              onClick={() => void navigate({ to: "/welcome" })}
            >{gt`Resume introduction`}</Button>
          ) : null}
          <IconAction label={gt`Hide these steps`} onClick={hide}>
            <XIcon />
          </IconAction>
        </span>
      </div>
      {canEdit ? (
        <div className="grid gap-3 px-3 pt-1 pb-5">
          <p className="text-sm text-muted-foreground">{gt`Edit your own clips or start with a Shopify or WooCommerce CSV. No account required.`}</p>
          <div className="flex flex-wrap gap-2 @max-[22rem]/today:grid @max-[22rem]/today:grid-cols-1">
            <Button variant="send" disabled={projects.opening} onClick={() => void editLocal()}>
              <ScissorsIcon />
              {gt`Edit footage`}
            </Button>
            <CatalogAction projects={projects} />
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 border-t px-3 pt-4">
        <h3 className="text-sm font-semibold">{gt`Optional setup`}</h3>
        <span className="text-xs text-muted-foreground tabular-nums">
          {gt`${{ done }} of ${{ count: steps.length }} done`}
        </span>
      </div>
      <ol className="mt-1 grid">
        {steps.map((step, index) => {
          const open = step === next;
          return (
            <li
              key={step.id}
              className={cn(
                "flex min-w-0 items-center gap-3 rounded-2xl px-3",
                open ? "my-1 flex-wrap border bg-card py-3" : "py-1",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-7 shrink-0 place-items-center rounded-full border text-xs font-medium tabular-nums",
                  step.done
                    ? "border-transparent bg-foreground text-background"
                    : open
                      ? "border-foreground"
                      : "text-muted-foreground",
                )}
              >
                {step.done ? <CheckIcon className="size-3.5" /> : index + 1}
              </span>
              {open ? (
                <>
                  <span className="grid min-w-[min(calc(100%_-_2.5rem),15rem)] flex-1 gap-0.5">
                    <span className="text-base font-semibold tracking-tight">{step.title}</span>
                    <span className="text-sm text-muted-foreground">{step.detail}</span>
                  </span>
                  <Button variant="outline" size="sm" className="ms-10 sm:ms-0" onClick={step.act}>
                    {step.action}
                    <ArrowRightIcon />
                  </Button>
                </>
              ) : step.done ? (
                <span className="py-1.5 text-sm text-muted-foreground">
                  {step.title}
                  <span className="sr-only">{gt`Done`}</span>
                </span>
              ) : (
                <button
                  type="button"
                  className="group/step -mx-2 flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={step.act}
                >
                  <span>{step.title}</span>
                  <span className="hidden min-w-0 flex-1 truncate text-muted-foreground sm:block">
                    {step.detail}
                  </span>
                  <ArrowRightIcon className="ms-auto size-4 shrink-0 text-muted-foreground" />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <div className="px-3 pt-2 pb-1">
        <FieldworkNotice />
      </div>
      {casting ? (
        <NewPerson
          environmentId={environmentId}
          clientId={company?.id ?? null}
          close={() => cast(false)}
          added={() => {
            refresh();
            cast(false);
          }}
        />
      ) : null}
    </section>
  );
}
