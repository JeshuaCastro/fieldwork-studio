import type { StudioConnection, StudioProvider } from "@t3tools/contracts";
import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { billingKey, creditUsage } from "@t3tools/shared/studio/credits";
import { paramProblem } from "@t3tools/shared/studio/models";
import { useGT } from "gt-react";
import { CheckIcon, ExternalLinkIcon, LogOutIcon, RefreshCwIcon, Trash2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { ensureLocalApi } from "../../localApi";
import { cn } from "../../lib/utils";
import { BrandLogo, makerOf, ProviderMark } from "../studio/BrandLogo";
import { Choice } from "../studio/Choice";
import {
  CREATIVE_PROVIDERS,
  signInTo,
  type CreativeAccounts,
  type Proof,
} from "../studio/creativeAccounts";
import { ModelParameter } from "../studio/StepControls";
import { useVideoPreference, videoDefault } from "../studio/videoPreferences";
import type { EnvironmentId } from "@t3tools/contracts";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { RadioGroup } from "../ui/radio-group";
import { Switch } from "../ui/switch";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const KEY_PAGE = "https://elevenlabs.io/app/settings/api-keys";

/** For signing in with another browser than the one that opens by itself. */
function CopySignIn({
  run,
  connectionId,
  busy,
}: {
  run: CreativeAccounts["run"];
  connectionId: string;
  busy: boolean;
}) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={busy}
      onClick={() =>
        void run({ type: "connection.authorize", connectionId }).then((result) => {
          if (result?.url) copyToClipboard(result.url);
        })
      }
    >
      {isCopied ? gt`Copied` : gt`Copy the link`}
    </Button>
  );
}

export function useStatusText(account: StudioConnection | undefined) {
  const gt = useGT();
  if (!account) return gt`Not connected`;
  switch (account.status) {
    case "connected":
      return account.credits === null
        ? gt`Connected`
        : gt`${{ credits: account.credits.toLocaleString() }} credits left`;
    case "authorizing":
      return gt`Waiting for your browser`;
    case "needs_attention":
      return account.statusDetail ?? gt`Needs attention`;
    case "disconnected":
      return account.statusDetail ?? gt`Not signed in`;
  }
}

/** One creative account in the provider list, shaped like the coding providers above it. */
export function CreativeProviderRow({
  account,
  selected,
  onSelect,
}: {
  account: StudioConnection;
  selected: boolean;
  onSelect: () => void;
}) {
  const gt = useGT();
  const status = useStatusText(account);
  return (
    <div
      data-slot="settings-row"
      className={cn(
        "group relative flex min-h-18 items-center gap-3 px-3 py-3 transition-colors sm:px-4",
        selected
          ? "bg-foreground/[0.06] forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
          : "hover:bg-muted/25",
      )}
    >
      <button
        type="button"
        className="absolute inset-0 cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={onSelect}
        aria-label={gt`Select ${{ provider: account.label }}`}
        aria-pressed={selected}
      />
      <span className="flex h-5 min-w-5 items-center self-start">
        <ProviderMark provider={account.provider} className="size-4" />
      </span>
      <span className="pointer-events-none min-w-0 flex-1">
        <span dir="auto" className="block truncate text-sm font-medium">
          {account.label}
        </span>
        <span className="mt-0.5 flex items-start gap-1.5 text-xs leading-normal text-muted-foreground/80">
          {account.status !== "connected" &&
          (account.status !== "disconnected" || account.statusDetail) ? (
            <span className="flex h-[1.45em] shrink-0 items-center">
              <span aria-hidden className="size-1.5 rounded-full bg-warning" />
            </span>
          ) : null}
          <span aria-live="polite" className="line-clamp-2 tabular-nums">
            {status}
          </span>
        </span>
      </span>
    </div>
  );
}

/** For a browser on another computer, whose way back cannot reach this one. */
export function PasteAddress({
  creative,
  account,
}: {
  creative: CreativeAccounts;
  account: StudioConnection;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("");
  if (!open)
    return (
      <Button size="xs" variant="ghost-muted" className="w-fit" onClick={() => setOpen(true)}>
        {gt`The page didn't load`}
      </Button>
    );
  return (
    <form
      className="flex max-w-xl items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void creative.run({
          type: "connection.complete",
          connectionId: account.id,
          callbackUrl: address.trim(),
        });
      }}
    >
      <Input
        autoFocus
        size="sm"
        aria-label={gt`Address of the page your browser opened`}
        placeholder={gt`Paste the address of that page`}
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        value={address}
        onChange={(event) => setAddress(event.target.value)}
      />
      <Button
        size="sm"
        type="submit"
        variant="outline"
        disabled={creative.busy || !address.trim()}
      >{gt`Finish`}</Button>
    </form>
  );
}

function VideoModels({
  environmentId,
  creative,
  account,
}: {
  environmentId: EnvironmentId;
  creative: CreativeAccounts;
  account: StudioConnection;
}) {
  const gt = useGT();
  const [pref, setPref] = useVideoPreference(environmentId);
  const [problem, setProblem] = useState<string | null>(null);
  const models = creative.models.filter((model) => model.connectionId === account.id);
  const chosen = videoDefault(pref, [account], models);
  if (account.status !== "connected" || models.length === 0) return null;
  return (
    <SettingsSection title={gt`Video models`}>
      {models.map((model) => {
        const on = chosen?.model === model;
        return (
          <SettingsRow
            key={model.id}
            title={
              <span className="flex items-center gap-2">
                <BrandLogo brand={makerOf(model.name)} />
                {model.name}
              </span>
            }
            description={[
              model.startFrame && gt`First frame`,
              model.endFrame && gt`Last frame`,
              model.maxReferences > 0 && gt`Up to ${{ count: model.maxReferences }} references`,
              model.fromCredits !== null && gt`From ${{ credits: model.fromCredits }} credits`,
            ]
              .filter(Boolean)
              .join(" · ")}
            control={
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                {on ? gt`Used for new shots` : null}
                <Switch
                  checked={on}
                  aria-label={gt`Use ${{ model: model.name }} for new shots`}
                  onCheckedChange={(next) => {
                    setProblem(null);
                    setPref(
                      next ? { payer: billingKey(account), modelId: model.id, params: {} } : null,
                    );
                  }}
                />
              </span>
            }
          >
            {on && pref && model.params.length > 0 ? (
              <div className="grid gap-2 pt-3 text-sm">
                {model.params.map((spec) => (
                  <ModelParameter
                    key={spec.id}
                    spec={spec}
                    value={pref.params[spec.id] ?? spec.default}
                    save={async (next) => {
                      const params = { ...pref.params, [spec.id]: next };
                      const wrong = paramProblem(model, params);
                      setProblem(wrong);
                      if (!wrong) setPref({ ...pref, params });
                    }}
                  />
                ))}
                {problem ? (
                  <p role="alert" className="text-xs text-destructive-foreground">
                    {problem}
                  </p>
                ) : null}
              </div>
            ) : null}
          </SettingsRow>
        );
      })}
    </SettingsSection>
  );
}

/** The selected creative account, laid out like a coding provider's own settings. */
export function CreativeProviderEditor({
  environmentId,
  creative,
  account,
}: {
  environmentId: EnvironmentId;
  creative: CreativeAccounts;
  account: StudioConnection;
}) {
  const gt = useGT();
  const [now] = useState(() => Date.now());
  const status = useStatusText(account);
  const { run, busy, canManage, error } = creative;
  const connectionId = account.id;
  const connected = account.status === "connected";
  const signedIn = connected || account.status === "needs_attention";
  const waiting = account.status === "authorizing";
  const used = creditUsage(account, creative.creditDays, now).charged;
  return (
    <>
      <SettingsSection
        title={account.label}
        icon={<ProviderMark provider={account.provider} className="size-4" />}
        headerAction={
          <Button
            size="icon-xs"
            variant="ghost-destructive"
            disabled={busy || !canManage}
            aria-label={gt`Remove ${{ name: account.label }}`}
            onClick={() => void run({ type: "connection.remove", connectionId })}
          >
            <Trash2Icon />
          </Button>
        }
      >
        <SettingsRow
          title={gt`Account`}
          description={account.account ?? undefined}
          status={
            <>
              {/* The balance has its own row. */}
              <span>{connected ? gt`Signed in` : status}</span>
              {waiting ? <PasteAddress creative={creative} account={account} /> : null}
              {error ? (
                <p role="alert" className="text-destructive-foreground">
                  {error}
                </p>
              ) : null}
            </>
          }
          control={
            connected && !account.keyed ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy || !canManage}
                onClick={() => void run({ type: "connection.disconnect", connectionId })}
              >
                <LogOutIcon />
                {gt`Sign out`}
              </Button>
            ) : account.keyed ? null : (
              <span className="flex items-center gap-1">
                {waiting ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || !canManage}
                    onClick={() => void run({ type: "connection.disconnect", connectionId })}
                  >{gt`Cancel`}</Button>
                ) : null}
                {waiting ? (
                  <CopySignIn busy={busy || !canManage} run={run} connectionId={connectionId} />
                ) : null}
                <Button
                  size="sm"
                  variant={waiting ? "outline" : "send"}
                  disabled={busy || !canManage}
                  onClick={() => void signInTo(run, connectionId)}
                >
                  <ExternalLinkIcon />
                  {waiting ? gt`Open the page again` : gt`Sign in`}
                </Button>
              </span>
            )
          }
        />
        {signedIn && (account.workspaces.length > 0 || account.workspaceId !== null) ? (
          <SettingsRow
            title={gt`Paid by`}
            control={
              <Choice
                label={gt`Workspace that pays`}
                value={account.workspaceId ?? ""}
                options={[{ id: "", name: gt`Personal balance` }, ...account.workspaces]}
                onChange={(id) =>
                  void run({
                    type: "connection.workspace",
                    connectionId,
                    workspaceId: id || null,
                  })
                }
              />
            }
          />
        ) : null}
        {signedIn ? (
          <SettingsRow
            title={gt`Credits`}
            description={gt`${{ credits: used.toLocaleString() }} used by Fieldwork this month`}
            control={
              <span className="flex items-center gap-2 text-sm tabular-nums">
                {account.credits === null
                  ? gt`Balance unavailable`
                  : gt`${{ credits: account.credits.toLocaleString() }} left`}
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  disabled={busy || !canManage}
                  aria-label={gt`Refresh ${{ name: account.label }}`}
                  onClick={() => void run({ type: "connection.refresh", connectionId })}
                >
                  <RefreshCwIcon />
                </Button>
              </span>
            }
          />
        ) : null}
      </SettingsSection>
      <VideoModels environmentId={environmentId} creative={creative} account={account} />
    </>
  );
}

/** The creative half of "Add provider". Picking one with nothing to fill in is the whole form. */
export function CreativeProviderOptions({
  value,
  disabled,
  onValueChange,
}: {
  value: StudioProvider | null;
  disabled: boolean;
  onValueChange: (provider: StudioProvider) => void;
}) {
  const gt = useGT();
  return (
    <div className="grid gap-2 pt-4">
      <span id="add-creative-provider" className="text-sm font-medium">
        {gt`Image, video and voice`}
      </span>
      <RadioGroup
        aria-labelledby="add-creative-provider"
        disabled={disabled}
        value={value ?? ""}
        onValueChange={(next) => {
          const provider = CREATIVE_PROVIDERS.find(({ id }) => id === next);
          if (provider) onValueChange(provider.id);
        }}
        className="grid grid-cols-1 sm:grid-cols-2"
      >
        {CREATIVE_PROVIDERS.map(({ id, name }) => (
          <ProviderOption key={id} value={id} icon={<ProviderMark provider={id} />} label={name} />
        ))}
      </RadioGroup>
    </div>
  );
}

export function ProviderOption({
  value,
  icon,
  label,
  children,
}: {
  value: string;
  icon: ReactNode;
  label: string;
  children?: ReactNode;
}) {
  return (
    <RadioPrimitive.Root
      value={value}
      className="relative flex cursor-pointer items-center gap-3 rounded-lg bg-card px-3 py-3 text-left text-muted-foreground outline-none ring-1 ring-black/5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-checked:bg-accent data-checked:text-foreground data-checked:ring-2 data-checked:ring-inset data-checked:ring-foreground dark:bg-white/3 dark:ring-white/5 dark:hover:bg-white/5 dark:data-checked:bg-accent dark:data-checked:ring-foreground"
    >
      {icon}
      <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{label}</span>
      <RadioPrimitive.Indicator
        className="grid size-5 shrink-0 place-items-center rounded-full bg-foreground text-background"
        aria-hidden
      >
        <CheckIcon className="size-3.5 shrink-0" />
      </RadioPrimitive.Indicator>
      {children}
    </RadioPrimitive.Root>
  );
}

/** What the chosen provider still needs, and the button that signs in. */
export function useAddCreative(
  creative: CreativeAccounts,
  provider: StudioProvider | null,
  added: (connectionId: string) => void,
) {
  const gt = useGT();
  const option = CREATIVE_PROVIDERS.find(({ id }) => id === provider);
  const [proof, setProof] = useState<Proof>("key");
  const [value, setValue] = useState("");
  if (!option) return null;
  const { id, name, proofs } = option;
  const asked = proofs.includes(proof) ? proof : proofs[0];
  const given = value.trim();
  const add = async () => {
    const result = await creative.run({
      type: "connection.create",
      provider: id,
      mode: "live",
      ...(given && asked ? (asked === "key" ? { apiKey: given } : { clientId: given }) : {}),
    });
    if (!result?.id) return;
    added(result.id);
    if (asked !== "key") await signInTo(creative.run, result.id);
  };
  const ready = creative.canManage && !creative.busy && (asked !== "key" || given !== "");
  return {
    fields: (
      <form
        className="grid gap-3 pt-4 empty:hidden"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) void add();
        }}
      >
        {proofs.length > 1 ? (
          <ToggleGroup
            size="sm"
            aria-label={gt`How to connect`}
            value={asked ? [asked] : []}
            onValueChange={([next]) => {
              if (next !== "key" && next !== "client") return;
              setProof(next);
              setValue("");
            }}
          >
            <ToggleGroupItem value="key">{gt`API key`}</ToggleGroupItem>
            <ToggleGroupItem value="client">{gt`Client ID`}</ToggleGroupItem>
          </ToggleGroup>
        ) : null}
        {asked ? (
          <div className="flex items-center gap-2">
            <Input
              key={id + asked}
              autoFocus
              type={asked === "key" ? "password" : "text"}
              aria-label={asked === "key" ? gt`${{ name }} API key` : gt`${{ name }} client ID`}
              placeholder={
                asked === "key"
                  ? gt`Paste your key`
                  : gt`Client ID from ${{ name }}, if you have one`
              }
              autoComplete="off"
              spellCheck={false}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
            {asked === "key" ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void ensureLocalApi().shell.openExternal(KEY_PAGE)}
              >
                <ExternalLinkIcon />
                {gt`Get a key`}
              </Button>
            ) : null}
          </div>
        ) : null}
        {creative.error ? (
          <p role="alert" className="text-sm text-destructive-foreground">
            {creative.error}
          </p>
        ) : null}
      </form>
    ),
    button: (
      <Button variant="send" size="sm" disabled={!ready} onClick={() => void add()}>
        {asked === "key" ? gt`Connect ${{ name }}` : gt`Sign in to ${{ name }}`}
      </Button>
    ),
  };
}
