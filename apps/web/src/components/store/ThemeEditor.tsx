import type { EnvironmentId, StudioSite, StudioThemeSection } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, EyeIcon, EyeOffIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { usePreparedConnection } from "../../state/session";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Choice } from "../studio/Choice";
import { IconAction } from "../studio/IconAction";
import type { RunStudio } from "../studio/newProject";
import { Activity } from "../studio/StudioLoading";
import { Switch } from "../ui/switch";
import { DraftLine, DraftText } from "./SiteFields";

/** The least a page is drawn at as a computer sees it. Smaller windows show it scaled down. */
const DESKTOP = 1360;

/** Every page a theme has, by its address in the store. */
export function useThemePages(site: StudioSite) {
  const gt = useGT();
  return [
    { id: "/", name: gt`Home` },
    ...site.pages.flatMap((page) =>
      page.product
        ? [{ id: `/products/${page.product.handle}`, name: page.product.title }]
        : page.kind === "page"
          ? [{ id: `/pages/${page.handle}`, name: page.title }]
          : [],
    ),
    { id: "/collections/all", name: gt`All products` },
    { id: "/cart", name: gt`Cart` },
    { id: "/search", name: gt`Search` },
    { id: "/pages/contact", name: gt`Contact` },
  ];
}

const isMessage = (value: unknown): value is { at?: unknown; picked?: unknown; y?: unknown } =>
  typeof value === "object" && value !== null && "fieldwork" in value;

/** The theme as a working store: its cart, options and links do what they will in Shopify. */
export function ThemePreview({
  environmentId,
  site,
  path,
  visit,
  phone,
  picking,
  shown,
  choose,
}: {
  environmentId: EnvironmentId;
  site: StudioSite;
  path: string;
  visit: (path: string) => void;
  phone: boolean;
  picking: boolean;
  /** The section being changed by hand. */
  shown: string | undefined;
  choose: (sectionId: string, name: string) => void;
}) {
  const gt = useGT();
  const connection = usePreparedConnection(environmentId);
  const base = connection._tag === "Some" ? connection.value.httpBaseUrl : window.location.origin;
  const frame = useRef<HTMLIFrameElement>(null);
  /** Where the page was scrolled to, to come back to it after a change loads it again. */
  const looking = useRef({ at: "", y: 0 });
  const box = useRef<HTMLDivElement>(null);
  const [room, measure] = useState({ width: 0, height: 0 });
  // Links inside move the page along by themselves. Only a choice or a change made here loads it.
  const [opened, load] = useState({ path, revision: site.revision, here: path });
  if (opened.revision !== site.revision || (path !== opened.here && path !== opened.path))
    load({ path, revision: site.revision, here: path });
  const key = site.code?.key ?? "";
  const address = new URL(`/api/studio/storefront/${key}${opened.path}`, base);
  address.searchParams.set("fw", String(opened.revision));
  const tell = useEffectEvent((message: object) =>
    frame.current?.contentWindow?.postMessage({ fieldwork: 1, ...message }, "*"),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hears the store inside the frame, which only answers by window messages.
  useEffect(() => {
    const hear = (event: MessageEvent<unknown>) => {
      if (event.source !== frame.current?.contentWindow || !isMessage(event.data)) return;
      const { at, picked, y } = event.data;
      if (typeof y === "number") looking.current = { ...looking.current, y };
      if (typeof at === "string") {
        if (looking.current.at === at) tell({ y: looking.current.y });
        else looking.current = { at, y: 0 };
        load((now) => ({ ...now, here: at }));
        visit(at);
        if (picking) tell({ pick: true });
      }
      if (typeof picked === "string") choose(picked, picked.replace(/[-_]+/gu, " "));
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the store in the frame whether a click picks a section.
  useEffect(() => tell({ pick: picking }), [picking]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- brings the section being changed into view inside the frame.
  useEffect(() => {
    if (shown) tell({ show: shown });
  }, [shown]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the frame is drawn to the size of its box, which only the DOM knows.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    return observeResize(element, () =>
      measure({ width: element.clientWidth, height: element.clientHeight }),
    );
  }, []);
  const scale = phone || !room.width ? 1 : Math.min(1, room.width / DESKTOP);
  return (
    <div className="flex min-h-0 flex-1 justify-center bg-muted/50 p-3">
      <div
        ref={box}
        className={cn(
          "relative h-full overflow-hidden rounded-xl border bg-white shadow-sm",
          phone ? "w-[390px] max-w-full" : "w-full",
        )}
      >
        <iframe
          ref={frame}
          title={gt`Store preview`}
          sandbox="allow-scripts allow-forms"
          src={address.href}
          className="absolute start-0 top-0 origin-top-left"
          style={{
            width: `${100 / scale}%`,
            height: `${100 / scale}%`,
            transform: `scale(${scale})`,
          }}
        />
      </div>
    </div>
  );
}

/** The words and choices of the page in view, section by section. */
export function ThemeFields({
  environmentId,
  site,
  path,
  run,
  open,
  show,
}: {
  environmentId: EnvironmentId;
  site: StudioSite;
  path: string;
  run: RunStudio;
  open: string | undefined;
  show: (sectionId: string | undefined) => void;
}) {
  const gt = useGT();
  const { data, error, refresh } = useEnvironmentQuery(
    serverEnvironment.studioFreshLook({
      environmentId,
      input: { type: "site.sections", siteId: site.id, path },
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- chat and undo change the theme on the server, so each revision is asked for again.
  useEffect(() => {
    if (site.revision) refresh();
  }, [refresh, site.revision]);
  const sections = data?.themeSections;
  if (!sections)
    return error ? (
      <p role="alert" className="p-4 text-sm">
        {error}
      </p>
    ) : (
      <Activity />
    );
  return (
    <section className="grid gap-3 border-b p-4">
      <h2 className="text-sm font-semibold">{gt`On this page`}</h2>
      <ul className="grid gap-1.5">
        {sections.map((section) => (
          <Section
            key={section.template + section.id}
            section={section}
            open={open === section.id}
            toggle={() => show(open === section.id ? undefined : section.id)}
            change={(change) =>
              void run({
                type: "site.section",
                siteId: site.id,
                template: section.template,
                sectionId: section.id,
                change,
              })
            }
          />
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {gt`Prices, titles and photos come from Shopify. Ask in chat to change the design.`}
      </p>
    </section>
  );
}

type Change = Extract<Parameters<RunStudio>[0], { type: "site.section" }>["change"];

function Section({
  section,
  open,
  toggle,
  change,
}: {
  section: StudioThemeSection;
  open: boolean;
  toggle: () => void;
  change: (change: Change) => void;
}) {
  const gt = useGT();
  const fixed = section.template.startsWith("sections/");
  const words = section.fields.find(({ type, value }) => type.startsWith("text") && value !== "");
  return (
    <li className="rounded-xl border bg-card">
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-xl p-2.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className={cn("grid min-w-0 flex-1", section.hidden && "opacity-50")}>
          <span className="truncate text-sm font-medium" dir="auto">
            {section.name}
          </span>
          {words ? (
            <span className="truncate text-xs text-muted-foreground" dir="auto">
              {String(words.value)}
            </span>
          ) : null}
        </span>
        <ChevronDownIcon className={cn("size-4 shrink-0", open && "rotate-180")} />
      </button>
      {open ? (
        <div className="grid gap-3 border-t p-3">
          {section.fields.map((field) => (
            <Field
              key={(field.block ?? "") + field.id}
              field={field}
              save={(value) =>
                change({
                  type: "set",
                  field: field.id,
                  value,
                  ...(field.block === undefined ? {} : { block: field.block }),
                })
              }
            />
          ))}
          {section.fields.length ? null : (
            <p className="text-xs text-muted-foreground">{gt`This part has nothing to fill in.`}</p>
          )}
          <span className="flex items-center gap-1">
            {fixed ? null : (
              <>
                <IconAction label={gt`Move up`} onClick={() => change({ type: "move", by: -1 })}>
                  <ArrowUpIcon />
                </IconAction>
                <IconAction label={gt`Move down`} onClick={() => change({ type: "move", by: 1 })}>
                  <ArrowDownIcon />
                </IconAction>
              </>
            )}
            <IconAction
              label={section.hidden ? gt`Show section` : gt`Hide section`}
              onClick={() => change({ type: "hide", hidden: !section.hidden })}
            >
              {section.hidden ? <EyeOffIcon /> : <EyeIcon />}
            </IconAction>
          </span>
        </div>
      ) : null}
    </li>
  );
}

function Field({
  field,
  save,
}: {
  field: StudioThemeSection["fields"][number];
  save: (value: string | boolean | number) => void;
}) {
  const text = String(field.value);
  switch (field.type) {
    case "checkbox":
      return (
        <label className="flex items-center justify-between gap-3 text-sm">
          {field.label}
          <Switch size="sm" checked={field.value === true} onCheckedChange={save} />
        </label>
      );
    case "select":
    case "radio":
      return (
        <div className="grid gap-1 text-xs text-muted-foreground">
          {field.label}
          <span className="-ms-2 flex min-w-0">
            <Choice
              size="sm"
              label={field.label}
              value={text}
              options={(field.options ?? []).map(({ value, label }) => ({
                id: value,
                name: label,
              }))}
              onChange={save}
            />
          </span>
        </div>
      );
    case "textarea":
    case "richtext":
      return <DraftText label={field.label} value={text} save={save} />;
    case "number":
    case "range":
      return (
        <DraftLine
          ltr
          label={field.label}
          value={text}
          save={(next) => {
            const amount = Number(next);
            if (next.trim() && Number.isFinite(amount)) save(amount);
          }}
        />
      );
    default:
      return <DraftLine label={field.label} value={text} save={save} />;
  }
}
