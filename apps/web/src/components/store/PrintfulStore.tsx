import type {
  PrintfulProduct,
  PrintfulVariant,
  StudioFileChoice,
  StudioFileAccount,
} from "@t3tools/contracts";
import { moneyOf } from "@t3tools/shared/studio/storefront";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { serviceNames } from "@t3tools/client-runtime/studio-files";
import { ClapperboardIcon, ImageIcon, ScissorsIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { addToComposer, composerKey, drafts } from "../studio/composerDrafts";
import { FileConnect } from "../studio/FileConnect";
import type { useNewProject } from "../studio/newProject";
import { useOpenProject } from "../studio/openStudio";
import { PrintfulPicker } from "../studio/PrintfulPicker";
import { Activity } from "../studio/StudioLoading";
import { useStudioCommands } from "../studio/useStudio";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Dialog, DialogPanel, DialogPopup, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";

type Projects = ReturnType<typeof useNewProject>;
type Selection = {
  projects: Projects;
  account: StudioFileAccount;
  product: PrintfulProduct;
  variant: PrintfulVariant;
  file: StudioFileChoice;
  coverOnly: boolean;
  work: (value: boolean) => void;
  close: () => void;
};
function Create({ projects, account, product, variant, file, coverOnly, work, close }: Selection) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId } = projects;
  const open = useOpenProject(environmentId);
  const { run, error } = useStudioCommands(environmentId);
  const [includePrice, include] = useState(false);
  const [confirmed, confirm] = useState(false);
  const [link, enter] = useState("");
  const [issue, report] = useState("");
  const [pending, ask] = useState<"video" | "image" | "agent" | null>(null);
  const title = variant.title.toLowerCase().includes(product.summary.title.toLowerCase())
    ? variant.title
    : product.summary.title + " · " + variant.title;
  const price =
    variant.price && Number(variant.price) > 0 && variant.status === "active" && title.length <= 80
      ? moneyOf(variant.price, variant.currency)
      : "";
  const url = URL.parse(link.trim());
  const invalid =
    !!link.trim() &&
    (!url || url.protocol !== "https:" || url.username !== "" || url.password !== "");
  const off = (coverOnly && !confirmed) || invalid;
  const start = async (mode: "edit" | "video" | "image" | "agent", append = false) => {
    if (off || projects.opening) return;
    const { clientId } = account;
    if (
      mode !== "edit" &&
      (drafts.get(composerKey(environmentId, clientId))?.files.length ?? 0) >= 8
    ) {
      return report(
        gt`The Studio draft already has eight files. Remove one before adding a mockup.`,
      );
    }
    const draft = drafts.get(composerKey(environmentId, clientId));
    if (mode !== "edit" && !append && (draft?.files.length || draft?.text.trim())) {
      ask(mode);
      return;
    }
    ask(null);
    report("");
    work(true);
    try {
      const response = await run({
        type: "files.mockup",
        clientId,
        accountId: account.id,
        pick: file.pick,
      });
      const image = response?.shopImage;
      if (!image) return;
      const bytes = Uint8Array.from(atob(image.base64), (c) => c.charCodeAt(0));
      const files = [new File([bytes], image.name, { type: image.mimeType, lastModified: 0 })];
      const facts = [
        gt`Product: ${{ name: title }}`,
        "Printful · " + product.summary.id + " / " + variant.id,
        ...(variant.sku ? ["SKU " + variant.sku] : []),
        ...(includePrice && price ? [gt`Price: ${{ price }}`] : []),
        ...(url ? [gt`Page it leads to: ${{ url: url.href }}`] : []),
      ].join("\n");
      if (mode === "edit") {
        const campaignId = await projects.startEdit({
          brandId: clientId,
          brief: facts,
          name: gt`${{ name: title.slice(0, 44) }} · Product video`,
          files,
          landingUrl: url?.href,
          product: { title, labels: [file.title], ...(includePrice && price ? { price } : {}) },
        });
        if (campaignId) {
          close();
          open(campaignId, { view: "edit" });
        }
        return;
      }
      addToComposer(environmentId, clientId, {
        mode,
        files,
        product: url ? { title, url: url.href } : undefined,
        text:
          mode === "agent"
            ? gt`Plan five original openings for short organic videos about this product. Give each a different reason to stop scrolling, not five wordings of one idea. Show the product early, keep each promise to what the product page says, and use no invented reviews, results or numbers. Then draft one shot for each opening in this project. Do not generate anything yet.` +
              "\n\n" +
              facts
            : mode === "video"
              ? gt`${{ name: title }} in use, in a real place, filmed on a phone. Keep the product exactly as it looks in the picture.`
              : gt`A photo of ${{ name: title }} in use, in a real place. Keep the product exactly as it looks in the picture.`,
      });
      projects.chooseCompany(clientId);
      close();
      void navigate({ to: "/studio" });
    } finally {
      work(false);
    }
  };
  return (
    <div className="grid min-w-0 gap-2 border-t pt-3">
      {coverOnly ? (
        <label className="flex items-center gap-2 text-xs">
          <Checkbox checked={confirmed} onCheckedChange={(v) => confirm(v)} />
          {gt`This photo matches my variant`}
        </label>
      ) : null}
      <Input
        size="sm"
        type="url"
        maxLength={1600}
        aria-label={gt`Product page (optional)`}
        placeholder={gt`Product page (optional)`}
        value={link}
        aria-invalid={invalid}
        onChange={(e) => enter(e.target.value)}
      />
      {invalid ? (
        <p className="text-xs text-destructive-foreground">{gt`Enter an HTTPS product link.`}</p>
      ) : null}
      {price ? (
        <label className="flex items-center gap-2 text-xs">
          <Checkbox checked={includePrice} onCheckedChange={(v) => include(v)} />
          {gt`Show ${{ price }} on the video`}
        </label>
      ) : null}
      <Button variant="send" disabled={off} onClick={() => void start("edit")}>
        <ScissorsIcon />
        {gt`Edit product video`}
      </Button>
      {pending ? (
        <div className="grid gap-2 rounded-lg border p-2 text-xs">
          <p>{gt`Your Studio draft already contains work. Add this product and prompt to it?`}</p>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" variant="ghost-muted" onClick={() => ask(null)}>{gt`Cancel`}</Button>
            <Button
              size="sm"
              variant="outline"
              disabled={off}
              onClick={() => void start(pending, true)}
            >{gt`Add to draft`}</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="outline" disabled={off} onClick={() => void start("video")}>
            <ClapperboardIcon />
            {gt`Make video`}
          </Button>
          <Button size="sm" variant="outline" disabled={off} onClick={() => void start("image")}>
            <ImageIcon />
            {gt`Make image`}
          </Button>
          <Button
            size="sm"
            variant="ghost-muted"
            disabled={off}
            onClick={() => void start("agent")}
          >{gt`Plan hooks`}</Button>
        </div>
      )}
      {issue || error || projects.error ? (
        <p className="text-xs break-words text-destructive-foreground" role="alert">
          {issue || error || projects.error}
        </p>
      ) : null}
    </div>
  );
}

export default function PrintfulStore({
  projects,
  close,
}: {
  projects: Projects;
  close: () => void;
}) {
  const gt = useGT();
  const { company, environmentId } = projects;
  const { run, error, busy, dismiss } = useStudioCommands(environmentId);
  const {
    data,
    refresh,
    error: problem,
  } = useEnvironmentQuery(
    company
      ? serverEnvironment.studioFreshLook({
          environmentId,
          input: { type: "files.list", clientId: company.id },
        })
      : null,
  );
  const [name, rename] = useState("");
  const [working, work] = useState(false);
  const [setup, manage] = useState(false);
  const account = data?.fileAccounts?.find((a) => a.service === "printful");
  const create = async () => {
    if (!name.trim() || busy) return;
    const made = await run({
      type: "client.save",
      name: name.trim(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      currency: "USD",
    });
    if (made?.id) projects.chooseCompany(made.id);
  };
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !working && !busy) close();
      }}
    >
      <DialogPopup data-studio-paper="" className="max-w-3xl" showCloseButton={!working && !busy}>
        <DialogHeader>
          <DialogTitle>
            {serviceNames.printful}
            {company ? " · " + company.name : ""}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {working ? (
            <div className="mb-2 flex justify-center" role="status">
              <Activity />
            </div>
          ) : null}
          <div className="grid min-w-0 gap-2 pb-1" inert={working}>
            {!company ? (
              <div className="mx-auto grid w-full max-w-sm gap-3 py-5">
                <Input
                  value={name}
                  maxLength={80}
                  placeholder={gt`Brand name`}
                  aria-label={gt`Brand name`}
                  onChange={(e) => rename(e.target.value)}
                />
                <Button
                  variant="send"
                  disabled={busy || !name.trim()}
                  onClick={() => void create()}
                >{gt`Create brand`}</Button>
                {error ? <p role="alert">{error}</p> : null}
              </div>
            ) : problem ? (
              <p role="alert" className="text-sm text-destructive-foreground">
                {problem}
              </p>
            ) : !data ? (
              <Activity />
            ) : setup || !account || account.needsSignIn ? (
              <div className="mx-auto w-full max-w-md">
                <FileConnect
                  clientId={company.id}
                  account={account}
                  run={run}
                  error={error}
                  service="printful"
                  done={() => {
                    refresh();
                    manage(false);
                  }}
                  cancel={() => {
                    dismiss();
                    if (account && !account.needsSignIn) manage(false);
                    else close();
                  }}
                />
              </div>
            ) : (
              <PrintfulPicker
                key={account.id}
                environmentId={environmentId}
                account={account}
                manage={() => manage(true)}
                renderAction={(product, variant, file, coverOnly) => (
                  <Create
                    key={variant.id}
                    account={account}
                    projects={projects}
                    product={product}
                    variant={variant}
                    file={file}
                    coverOnly={coverOnly}
                    work={work}
                    close={close}
                  />
                )}
              />
            )}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
