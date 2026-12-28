import type {
  StudioAsset,
  StudioCampaignView,
  StudioChannel,
  StudioChannelAccount,
  StudioPostSettings,
  StudioRelease,
  StudioVersion,
} from "@t3tools/contracts";
import {
  clientSignOff,
  fileIdOf,
  needsClient,
  postCopy,
} from "@t3tools/shared/studio/clientReview";
import { isAdNetwork, adAccount, normalizeAdId } from "@t3tools/shared/studio/csv";
import { postProblem, postsItself } from "@t3tools/shared/studio/posting";
import { unclearedFiles } from "@t3tools/shared/studio/rights";
import { useGT } from "gt-react";
import { ClipboardIcon, DownloadIcon, LinkIcon, StopCircleIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { useAssetUrlState } from "../../assets/assetUrls";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { useEnvironmentQueryData } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { downloadMedia } from "../media/mediaContent";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { BrandLogo } from "./BrandLogo";
import { ChannelConnect } from "./ChannelConnect";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import { PostChoices, useChannelOptions, usePostProblemText } from "./PostChoices";
import { MetaConnect } from "./MetaConnect";
import { Frame } from "./StudioMedia";
import { useChannels, useReleaseStatusNames } from "./studioNames";
import { asTime, todayFor } from "./studioTime";
import type { Session } from "./useStudio";

/** Footage nobody has cleared. Saying yes is the record; a licence can be added to it. */
export function ClearRights({
  session,
  files,
  cancel,
}: {
  session: Pick<Session, "campaign" | "run" | "busy" | "environmentId">;
  files: ReadonlyArray<StudioAsset>;
  cancel: () => void;
}) {
  const gt = useGT();
  const { campaign: c, run, busy, environmentId } = session;
  const [note, setNote] = useState("");
  const clear = async () => {
    for (const file of files) {
      const saved = await run({
        type: "media.rights",
        campaignId: c.id,
        assetId: file.id,
        rights: {
          status: "cleared",
          note: note.trim() || gt`Confirmed in Fieldwork that we may use this`,
          expiresAt: null,
        },
      });
      if (!saved) return;
    }
  };
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void clear();
      }}
    >
      <p className="text-center font-medium">{gt`Do you have permission to use these?`}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {files.map((file) => (
          <span
            key={file.id}
            role="img"
            aria-label={file.name}
            className="size-16 overflow-hidden rounded-md bg-muted"
          >
            <Frame environmentId={environmentId} asset={file} thumbnail />
          </span>
        ))}
      </div>
      <Input
        aria-label={gt`License or who said yes`}
        placeholder={gt`License or who said yes (optional)`}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={cancel}>{gt`Not yet`}</Button>
        <Button variant="send" type="submit" disabled={busy}>{gt`Yes, we do`}</Button>
      </div>
    </form>
  );
}

/** Whether the client approved exactly this file and these words, when they were asked to. */
const useClientCheck = (session: Session) => {
  const gt = useGT();
  return (
    version: StudioVersion | undefined,
    post: Pick<StudioRelease, "caption" | "landingUrl">,
  ) => {
    const { campaign: c } = session;
    const file = version && c.assets.find((a) => a.id === fileIdOf(version));
    if (!version || !file || !needsClient(c, version)) return { missing: false, text: null };
    const signOff = clientSignOff(c, { ...post, sha256: file.sha256 });
    return signOff.status === "approved"
      ? { missing: false, text: gt`${signOff.answer.person.name} approved this` }
      : {
          missing: true,
          text:
            signOff.status === "changes"
              ? gt`The client asked for changes.`
              : gt`The client has not approved this exact video, caption and link.`,
        };
  };
};

const adSourceOf = (session: Session) =>
  session.campaign.sources.find(
    (s) => s.kind === "meta_ads" && s.hasToken && s.pageId !== null && s.adSetId !== null,
  );

/** Whether anything in a video was generated, so its AI label starts out right. */
const madeWithAi = (c: StudioCampaignView, version: StudioVersion) => {
  const pending = [fileIdOf(version), ...version.clips.map((clip) => clip.assetId)];
  const seen = new Set<string>();
  while (pending.length) {
    const id = pending.pop();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const file = c.assets.find((a) => a.id === id);
    if (file?.origin.type === "generated") return true;
    pending.push(...(file?.sourceAssetIds ?? []));
  }
  return false;
};

const sentKey = (version: StudioVersion, place?: StudioChannelAccount) =>
  place ? `${version.id} ${place.id}` : version.id;

/** Where, what it says and when. Pressing the button is the approval; the file is frozen with it. */
export function PostForm({
  session,
  versions,
  done,
}: {
  session: Session;
  /** Several go out one after another, at the pace chosen here. */
  versions: readonly [StudioVersion, ...StudioVersion[]];
  /** Says whether something went out, or the form was only closed. */
  done: (posted?: boolean) => void;
}) {
  const gt = useGT();
  const [version] = versions;
  const several = versions.length > 1;
  const channels = useChannels();
  const { campaign: c, run, busy } = session;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The brand record says whether this is the example.
  const { client: brand } = c;
  const adSource = brand.demo ? undefined : adSourceOf(session);
  const accountFor = (id: StudioChannel) =>
    c.releases.findLast((r) => r.channel === id)?.accountId ??
    (id === "meta_ads" ? (adSource?.accountId ?? "") : "");
  const original = c.releases.find((r) => r.id === version.test?.controlReleaseId);
  const [channel, setChannel] = useState<StudioChannel>(
    original?.channel ?? c.releases.at(-1)?.channel ?? (adSource ? "meta_ads" : "instagram"),
  );
  const [account, setAccount] = useState(() => original?.accountId ?? accountFor(channel));
  const [copies, setCopies] = useState(
    () => new Map(versions.map((item) => [item.id, postCopy(c, item)])),
  );
  const copyFor = (item: StudioVersion) => copies.get(item.id) ?? postCopy(c, item);
  const changeCopy = (item: StudioVersion, patch: Partial<ReturnType<typeof postCopy>>) =>
    setCopies(new Map(copies).set(item.id, { ...copyFor(item), ...patch }));
  const linked = versions.some((item) => copyFor(item).landingUrl.trim());
  const controls = c.releases.filter((r) => r.liveAt && r.channel === channel);
  const [compare, setCompare] = useState<string>("");
  const [hypothesis, setHypothesis] = useState("");
  const comparison = controls.find((r) => r.id === compare);
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [later, setLater] = useState(several);
  const [every, setEvery] = useState(24);
  const [when, setWhen] = useState("");
  const [connecting, setConnecting] = useState<false | "new" | "manage">(false);
  const paused = channel === "meta_ads" && adSource !== undefined;
  const { environmentId } = session;
  const posting = !brand.demo && postsItself(channel) ? channel : null;
  const channelAccounts =
    useEnvironmentQueryData(serverEnvironment.studioOverview({ environmentId, input: {} }))
      ?.channels ?? [];
  const profiles = channelAccounts.filter((p) => p.clientId === brand.id && p.channel === posting);
  const [profileId, chooseProfile] = useState<string>();
  const profile =
    profiles.find((p) => p.id === profileId) ??
    profiles.find((p) => p.accountId === account) ??
    profiles[0];
  const [settings, set] = useState<StudioPostSettings>(() => ({
    title: version.name,
    aiMade: versions.some((item) => madeWithAi(c, item)),
  }));
  const allowed = useChannelOptions(environmentId, profile);
  const options = allowed.data?.channelOptions;
  /** The same video can go to a company's Instagram and its Facebook Page at once. */
  const pair = posting === "instagram" ? "facebook" : posting === "facebook" ? "instagram" : null;
  const pairs = channelAccounts.filter(
    (p) => p.clientId === brand.id && p.channel === pair && p.status === "connected",
  );
  const [alsoId, setAlso] = useState("");
  const also = profile ? pairs.find((p) => p.id === alsoId) : undefined;
  const alsoAllowed = useChannelOptions(environmentId, also);
  const alsoOptions = alsoAllowed.data?.channelOptions;
  const allSent = versions.every(
    (item) => sent.has(item.id) && (!also || sent.has(sentKey(item, also))),
  );
  const problemText = usePostProblemText();
  const problem =
    posting && profile
      ? versions
          .map((item) =>
            postProblem(posting, {
              caption: copyFor(item).caption,
              settings: several ? { ...settings, title: item.name.slice(0, 100) } : settings,
              seconds: c.assets.find((a) => a.id === fileIdOf(item))?.durationSeconds ?? null,
              maxSeconds: options?.maxSeconds ?? null,
              ...(options?.privacy.length ? { privacy: options.privacy } : {}),
            }),
          )
          .find((found) => found !== null)
      : undefined;
  const alsoProblem = also
    ? versions
        .map((item) =>
          postProblem(also.channel, {
            caption: copyFor(item).caption,
            settings,
            seconds: c.assets.find((a) => a.id === fileIdOf(item))?.durationSeconds ?? null,
            maxSeconds: alsoOptions?.maxSeconds ?? null,
          }),
        )
        .find((found) => found !== null)
    : undefined;
  const check = useClientCheck(session);
  const checks = new Map(versions.map((item) => [item.id, check(item, copyFor(item))]));
  const client = [...checks.values()].find((x) => x.missing) ?? {
    missing: false,
    text: several ? null : (checks.get(version.id)?.text ?? null),
  };
  const post = async (publisher: StudioRelease["publisher"]) => {
    if (sending || (comparison && !hypothesis.trim())) return;
    setSending(true);
    try {
      const first = later && when ? new Date(when) : null;
      for (const [index, item] of versions.entries()) {
        // Whole days keep the hour of the day, also across a clock change.
        const at = first && new Date(first);
        at?.setHours(at.getHours() + index * (every % 24));
        at?.setDate(at.getDate() + index * Math.floor(every / 24));
        // Each place is its own post, so one that fails leaves the other alone.
        for (const place of publisher === "channel" && also ? [undefined, also] : [undefined]) {
          if (sent.has(sentKey(item, place))) continue;
          if (!(await postOne(publisher, item, at?.toISOString() ?? null, place))) return;
        }
      }
      done(true);
    } finally {
      setSending(false);
    }
  };
  const postOne = async (
    publisher: StudioRelease["publisher"],
    version: StudioVersion,
    scheduledAt: string | null,
    place: StudioChannelAccount | undefined,
  ) => {
    const saved = await run({
      type: "release.save",
      campaignId: c.id,
      versionId: version.id,
      name: version.name,
      accountId: place?.accountId ?? (posting && profile ? profile.accountId : account.trim()),
      ...(publisher === "channel"
        ? { post: several ? { ...settings, title: version.name.slice(0, 100) } : settings }
        : {}),
      channel: place?.channel ?? channel,
      caption: copyFor(version).caption,
      landingUrl: copyFor(version).landingUrl.trim(),
      scheduledAt,
      offer:
        c.releases.find((r) => r.id === version.test?.controlReleaseId)?.offer ?? c.draft.offer,
      checkpointDays: 7,
      publisher,
      // A comparison only means something on the channel it was chosen for.
      controlReleaseId: place ? null : (version.test?.controlReleaseId ?? comparison?.id ?? null),
      hypothesis: place ? "" : (version.test?.hypothesis ?? (comparison ? hypothesis.trim() : "")),
    });
    if (!saved?.id) return false;
    setSent((previous) => new Set([...previous, sentKey(version, place)]));
    const ref = { campaignId: c.id, releaseId: saved.id };
    // The button said so: posting without the client is a choice, recorded with the post.
    const approval = {
      type: "release.approve" as const,
      ...ref,
      withoutClient: checks.get(version.id)?.missing ?? false,
    };
    if (!(await run(approval))) return false;
    return later || (await run({ type: "release.publish", ...ref })) !== null;
  };
  const publisher = brand.demo
    ? "demo"
    : paused
      ? "meta_ads"
      : posting && profile
        ? "channel"
        : "manual";
  const automatic = paused || publisher === "channel";
  const reportOnly = isAdNetwork(channel);
  const accountLabel =
    channel === "google_ads"
      ? gt`Customer ID`
      : channel === "tiktok_ads"
        ? gt`Advertiser ID`
        : gt`Account`;
  if (connecting && posting)
    return (
      <ChannelConnect
        environmentId={environmentId}
        clientId={brand.id}
        channel={posting}
        account={connecting === "manage" ? profile : undefined}
        run={run}
        error={session.error}
        close={(id) => {
          if (id) chooseProfile(id);
          setConnecting(false);
        }}
      />
    );
  if (connecting)
    return (
      <MetaConnect
        clientId={brand.id}
        campaignId={c.id}
        source={c.sources.find((s) => s.kind === "meta_ads")}
        profiles={channelAccounts}
        run={run}
        error={session.error}
        close={() => setConnecting(false)}
      />
    );
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void post(publisher);
      }}
    >
      <ToggleGroup
        aria-label={gt`Where`}
        className="max-w-full flex-wrap"
        value={[channel]}
        onValueChange={([value]) => {
          const next = channels.find(({ id }) => id === value)?.id;
          if (!next) return;
          setChannel(next);
          setAccount(accountFor(next));
        }}
      >
        {channels.map(({ id, name }) => (
          <ToggleGroupItem key={id} value={id}>
            <BrandLogo brand={id} className="size-3.5" />
            {name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {posting && profile ? (
        <div className="flex flex-wrap items-center gap-1">
          {profiles.length > 1 ? (
            <Choice
              label={gt`Profile`}
              value={profile.id}
              options={profiles.map((p) => ({ id: p.id, name: p.name }))}
              onChange={chooseProfile}
            />
          ) : (
            <span className="pe-1 font-medium" dir="auto">
              {profile.name}
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost-muted"
            onClick={() => setConnecting("manage")}
          >
            {profile.status === "connected" ? gt`Manage` : gt`Connect again`}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost-muted"
            onClick={() => setConnecting("new")}
          >{gt`Add another`}</Button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1">
            <Input
              required
              aria-label={accountLabel}
              placeholder={accountLabel}
              aria-invalid={
                reportOnly && !!account.trim() && !normalizeAdId(adAccount(channel, account))
              }
              inputMode={reportOnly ? "numeric" : "text"}
              value={account}
              onChange={(e) => setAccount(e.target.value)}
            />
          </span>
          {posting ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setConnecting("new")}
            >{gt`Connect to post from here`}</Button>
          ) : null}
        </div>
      )}
      {reportOnly ? (
        <p className="text-xs leading-relaxed text-muted-foreground">{gt`Publish the approved file in your ad account. Add its numeric ad ID here or link it when importing a daily report in Results.`}</p>
      ) : null}
      {versions.map((item) => {
        const copy = copyFor(item);
        const status = checks.get(item.id);
        const source = c.releases.find((r) => r.id === item.test?.controlReleaseId);
        return (
          <fieldset
            key={item.id}
            disabled={sending || sent.has(item.id)}
            className="grid min-w-0 gap-2"
          >
            {several ? (
              <legend className="mb-1 truncate text-xs font-medium" dir="auto">
                {item.name}
              </legend>
            ) : null}
            <Textarea
              rows={2}
              aria-label={gt`Caption`}
              placeholder={gt`Caption`}
              value={copy.caption}
              onChange={(e) => changeCopy(item, { caption: e.target.value })}
            />
            <Input
              type="url"
              aria-label={gt`Link`}
              placeholder={gt`Link`}
              value={copy.landingUrl}
              onChange={(e) => changeCopy(item, { landingUrl: e.target.value })}
            />
            {source ? (
              <p className="text-xs text-muted-foreground">
                {source.channel !== channel ||
                source.accountId !== (publisher === "channel" ? profile?.accountId : account.trim())
                  ? gt`Different account or channel. Results may not be comparable. `
                  : null}
                {gt`Compare with ${{ name: source.name }} after 7 days`} · {item.test?.hypothesis}
              </p>
            ) : null}
            {sent.has(item.id) ? (
              <p className="text-xs">{gt`Saved. Check this post in Videos before trying again.`}</p>
            ) : status?.text ? (
              <p
                className={
                  status.missing
                    ? "text-xs text-destructive-foreground"
                    : "text-xs text-muted-foreground"
                }
              >
                {status.text}
              </p>
            ) : null}
          </fieldset>
        );
      })}
      {controls.length && versions.some((item) => !item.test?.controlReleaseId) ? (
        <div className="grid gap-2">
          <Choice
            label={gt`Compare after seven days`}
            value={comparison?.id ?? ""}
            options={[
              { id: "", name: gt`No comparison` },
              ...controls.map((r) => ({ id: r.id, name: r.name })),
            ]}
            onChange={setCompare}
          />
          {comparison ? (
            <Input
              required
              aria-label={gt`Hypothesis`}
              placeholder={gt`What are you testing?`}
              value={hypothesis}
              onChange={(e) => setHypothesis(e.target.value)}
            />
          ) : null}
        </div>
      ) : null}
      {(posting === "instagram" || posting === "tiktok") && linked ? (
        <p className="text-xs text-muted-foreground">{gt`Links in a caption can’t be tapped here. After posting, put this post’s tracked link in the profile’s bio.`}</p>
      ) : posting === "youtube" && profile && linked ? (
        <p className="text-xs text-muted-foreground">{gt`The tracked link is added to the description.`}</p>
      ) : null}
      {profile && pair && pairs.length ? (
        <div className="grid gap-2 text-sm">
          {pairs.map((p) => (
            <label key={p.id} className="flex items-center gap-2 has-disabled:opacity-50">
              <Checkbox
                disabled={sending || sent.size > 0}
                checked={also?.id === p.id}
                onCheckedChange={(next) => setAlso(next ? p.id : "")}
              />
              <BrandLogo brand={pair} />
              <span>{gt`Also post to ${{ channel: channels.find(({ id }) => id === pair)?.name ?? "" }}`}</span>
              <span className="truncate text-muted-foreground" dir="auto">
                {p.name}
              </span>
            </label>
          ))}
          {alsoProblem ? (
            <p role="alert" className="text-xs text-destructive-foreground">
              {problemText(alsoProblem)}
            </p>
          ) : alsoAllowed.error ? (
            <p role="alert" className="text-xs text-destructive-foreground">
              {alsoAllowed.error}
            </p>
          ) : null}
        </div>
      ) : null}
      {posting && profile ? (
        <PostChoices
          key={profile.id}
          account={profile}
          options={options}
          error={allowed.error}
          retry={allowed.refresh}
          settings={settings}
          titled={!several}
          change={(patch) => set({ ...settings, ...patch })}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {several ? (
          <span>{gt`First one`}</span>
        ) : (
          <ToggleGroup
            aria-label={gt`When`}
            value={[later ? "later" : "now"]}
            onValueChange={([value]) => {
              if (value) setLater(value === "later");
            }}
          >
            <ToggleGroupItem value="now">{gt`Now`}</ToggleGroupItem>
            <ToggleGroupItem value="later">{gt`Later`}</ToggleGroupItem>
          </ToggleGroup>
        )}
        {later ? (
          <span className="w-52">
            <Input
              type="datetime-local"
              required
              aria-label={gt`Date and time`}
              value={when}
              onChange={(e) => setWhen(e.target.value)}
            />
          </span>
        ) : null}
        {several ? (
          <Choice
            label={gt`Then one`}
            value={String(every)}
            options={[
              { id: "3", name: gt`then every 3 hours` },
              { id: "12", name: gt`then every 12 hours` },
              { id: "24", name: gt`then every day` },
              { id: "48", name: gt`then every 2 days` },
              { id: "168", name: gt`then every week` },
            ]}
            onChange={(next) => setEvery(Number(next))}
          />
        ) : null}
        <span className="ms-auto flex gap-1">
          <Button variant="ghost" onClick={() => done()}>{gt`Cancel`}</Button>
          {automatic ? (
            <Button
              variant="ghost"
              disabled={
                busy ||
                sending ||
                allSent ||
                (paused && !account.trim()) ||
                (!!comparison && !hypothesis.trim())
              }
              onClick={() => void post("manual")}
            >{gt`I'll post it`}</Button>
          ) : channel === "meta_ads" && !brand.demo ? (
            <Button variant="outline" onClick={() => setConnecting("new")}>{gt`Connect`}</Button>
          ) : null}
          <Button
            variant="send"
            type="submit"
            title={problem ? problemText(problem) : undefined}
            disabled={
              busy ||
              sending ||
              allSent ||
              (!!comparison && !hypothesis.trim()) ||
              (publisher === "channel"
                ? !options ||
                  problem !== undefined ||
                  (also !== undefined && (!alsoOptions || alsoProblem !== undefined))
                : reportOnly
                  ? !normalizeAdId(adAccount(channel, account))
                  : !account.trim())
            }
          >
            {client.missing
              ? later
                ? gt`Schedule anyway`
                : gt`Continue anyway`
              : later
                ? several
                  ? gt`Schedule ${{ count: versions.length }}`
                  : gt`Schedule`
                : brand.demo
                  ? gt`Post sample`
                  : paused
                    ? gt`Create paused ad`
                    : publisher === "channel"
                      ? gt`Post now`
                      : gt`Continue`}
          </Button>
        </span>
      </div>
      {problem && options ? (
        <p className="text-end text-xs text-muted-foreground">{problemText(problem)}</p>
      ) : null}
      {publisher === "channel" && later ? (
        <p className="text-xs text-muted-foreground">{gt`Keep Fieldwork open at that time. A post that is over an hour late waits for you instead.`}</p>
      ) : null}
    </form>
  );
}

/** Everything needed to post by hand, then the ID that ties the post to its results. */
function PostByHand({ session, item }: { session: Session; item: StudioRelease }) {
  const gt = useGT();
  const { campaign: c, busy, run, environmentId } = session;
  const [external, setExternal] = useState(item.preparedId ?? "");
  const [when, setWhen] = useState(() => todayFor(session));
  const file = c.assets.find((a) => a.id === item.frozen?.assetId);
  const url = useAssetUrlState(environmentId, {
    _tag: "studio-media",
    assetId: item.frozen?.assetId ?? "",
  });
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run({
          type: "release.confirm",
          campaignId: item.campaignId,
          releaseId: item.id,
          accountId: item.accountId,
          externalId: external.trim(),
          effectiveFrom: when,
        });
      }}
    >
      {item.publisher === "channel" && item.statusDetail ? (
        <p>{item.statusDetail}</p>
      ) : item.preparedId ? (
        <p>{gt`Turn the ad on in Ads Manager.`}</p>
      ) : (
        <div className="flex flex-wrap gap-1">
          <Button
            size="sm"
            variant="outline"
            disabled={url._tag !== "Success" || !file}
            onClick={() => {
              if (url._tag === "Success" && file) void downloadMedia(url.url, file.name);
            }}
          >
            <DownloadIcon />
            {gt`Video`}
          </Button>
          {item.caption ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void writeTextToClipboard(item.caption)}
            >
              <ClipboardIcon />
              {gt`Caption`}
            </Button>
          ) : null}
          {item.trackedUrl ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void writeTextToClipboard(item.trackedUrl)}
            >
              <LinkIcon />
              {gt`Link`}
            </Button>
          ) : null}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-32 flex-1">
          <Input
            required
            aria-label={
              postsItself(item.channel)
                ? gt`Post link`
                : isAdNetwork(item.channel)
                  ? gt`Ad ID`
                  : gt`Post ID`
            }
            placeholder={
              postsItself(item.channel)
                ? gt`Post link`
                : isAdNetwork(item.channel)
                  ? gt`Ad ID`
                  : gt`Post ID`
            }
            value={external}
            onChange={(e) => setExternal(e.target.value)}
          />
        </span>
        <span className="w-36">
          <Input
            type="date"
            required
            aria-label={gt`First day live`}
            value={when}
            onChange={(e) => setWhen(e.target.value)}
          />
        </span>
        <Button
          variant="send"
          type="submit"
          disabled={
            busy || !external.trim() || (isAdNetwork(item.channel) && !normalizeAdId(external))
          }
        >{gt`It's live`}</Button>
      </div>
    </form>
  );
}

function EndPost({ session, item }: { session: Session; item: StudioRelease }) {
  const gt = useGT();
  const [when, setWhen] = useState<string | null>(null);
  if (when === null)
    return (
      <IconAction label={gt`It stopped running`} onClick={() => setWhen(todayFor(session))}>
        <StopCircleIcon />
      </IconAction>
    );
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        void session
          .run({
            type: "release.end",
            campaignId: item.campaignId,
            releaseId: item.id,
            effectiveTo: when,
          })
          .then((result) => {
            if (result) setWhen(null);
          });
      }}
    >
      <Input
        type="date"
        size="sm"
        required
        aria-label={gt`Last day live`}
        value={when}
        onChange={(e) => setWhen(e.target.value)}
      />
      <Button variant="send" size="sm" type="submit" disabled={session.busy}>{gt`Ended`}</Button>
    </form>
  );
}

/** One post of a video, with the single thing it needs next. */
export function PostRow({ session, item }: { session: Session; item: StudioRelease }) {
  const gt = useGT();
  const statuses = useReleaseStatusNames();
  const channel = useChannels().find((option) => option.id === item.channel)?.name;
  const { campaign: c, busy, run } = session;
  const [clearing, setClearing] = useState(false);
  const [now] = useState(() => Date.now());
  const ref = { campaignId: item.campaignId, releaseId: item.id };
  const version = c.versions.find((v) => v.id === item.versionId);
  const file = version && c.assets.find((a) => a.id === fileIdOf(version));
  const client = useClientCheck(session)(version, item);
  // Approved here with the client's yes, which they have since taken back.
  const waiting = item.status === "approved" || item.status === "failed";
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The release records which client approval it was frozen with.
  const lapsed = waiting && item.frozen?.client != null && client.missing;
  const files = file
    ? unclearedFiles(file, c.assets, Math.max(now, Date.parse(item.scheduledAt ?? "") || 0))
    : [];
  const draft = item.status === "draft";
  const itself = item.publisher === "channel";
  const profile = useEnvironmentQueryData(
    itself
      ? serverEnvironment.studioOverview({ environmentId: session.environmentId, input: {} })
      : null,
  )?.channels?.find((p) => p.channel === item.channel && p.accountId === item.accountId);
  if (clearing && files.length > 0)
    return <ClearRights session={session} files={files} cancel={() => setClearing(false)} />;
  return (
    <article className="grid gap-2 border-t pt-3">
      <div className="flex min-h-7 flex-wrap items-center gap-2">
        <span
          className={
            item.status === "live"
              ? "size-2 rounded-full bg-success"
              : item.status === "failed"
                ? "size-2 rounded-full bg-destructive"
                : "size-2 rounded-full bg-muted-foreground/40"
          }
        />
        <BrandLogo brand={item.channel} />
        <span className="font-medium">{channel}</span>
        {profile ? <span dir="auto">{profile.name}</span> : null}
        <span className="text-muted-foreground">
          {item.scheduledAt && (draft || waiting)
            ? asTime(item.scheduledAt)
            : statuses[item.status]}
          {item.simulated ? " · " + gt`Sample` : null}
        </span>
        <span className="ms-auto flex items-center gap-1">
          {draft ? (
            <>
              <IconAction
                label={gt`Delete`}
                disabled={busy}
                onClick={() => void run({ type: "release.remove", ...ref })}
              >
                <Trash2Icon />
              </IconAction>
              {version?.approval === "approved" ? (
                <Button
                  variant="send"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    files.length > 0
                      ? setClearing(true)
                      : void run({
                          type: "release.approve",
                          ...ref,
                          withoutClient: client.missing,
                        })
                  }
                >
                  {client.missing ? gt`Approve anyway` : gt`Approve`}
                </Button>
              ) : null}
            </>
          ) : null}
          {lapsed ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void run({ type: "release.approve", ...ref, withoutClient: true })}
            >{gt`Post without them`}</Button>
          ) : null}
          {itself && item.status === "approved" ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void run({ type: "release.remove", ...ref })}
            >{gt`Cancel post`}</Button>
          ) : null}
          {item.status === "live" && item.trackedUrl && postsItself(item.channel) ? (
            <IconAction
              label={gt`Copy tracked link for the bio`}
              onClick={() => void writeTextToClipboard(item.trackedUrl)}
            >
              <LinkIcon />
            </IconAction>
          ) : null}
          {waiting && !lapsed && item.publisher !== "manual" ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void run({ type: "release.publish", ...ref, manual: true })}
            >{gt`I'll post it`}</Button>
          ) : null}
          {waiting && !lapsed ? (
            <Button
              variant="send"
              size="sm"
              disabled={busy}
              onClick={() => void run({ type: "release.publish", ...ref })}
            >
              {item.publisher !== "manual" && item.status === "failed"
                ? gt`Try again`
                : item.publisher === "meta_ads"
                  ? gt`Create paused ad`
                  : itself
                    ? gt`Post now`
                    : gt`Post`}
            </Button>
          ) : null}
          {item.status === "live" ? <EndPost session={session} item={item} /> : null}
        </span>
      </div>
      {(draft || lapsed) && client.missing ? <p>{client.text}</p> : null}
      {draft ? (
        <p className="break-words" dir="auto">
          {[profile?.name ?? item.accountId, item.caption, item.landingUrl]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}
      {item.status === "failed" && item.statusDetail ? (
        <p role="alert" className="text-destructive-foreground">
          {item.statusDetail}
        </p>
      ) : null}
      {item.status === "awaiting_confirmation" ? (
        <PostByHand key={item.preparedId ?? ""} session={session} item={item} />
      ) : null}
    </article>
  );
}
