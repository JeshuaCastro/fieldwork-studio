import type {
  EnvironmentId,
  StudioChannelAccount,
  StudioChannelOptions,
  StudioPostSettings,
} from "@t3tools/contracts";
import type { PostProblem } from "@t3tools/shared/studio/posting";
import { useGT } from "gt-react";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Choice } from "./Choice";
import { Activity } from "./StudioLoading";

export const useChannelOptions = (
  environmentId: EnvironmentId,
  account: StudioChannelAccount | undefined,
) =>
  useEnvironmentQuery(
    account
      ? serverEnvironment.studioFreshLook({
          environmentId,
          input: { type: "channel.options", channelId: account.id },
        })
      : null,
  );

export const usePostProblemText = () => {
  const gt = useGT();
  return (problem: PostProblem) =>
    typeof problem === "object"
      ? gt`This profile takes videos of up to ${{ count: problem.tooLong }} seconds.`
      : {
          caption: gt`The caption is too long for this channel.`,
          title: gt`Add a title without < or >.`,
          privacy: gt`Choose who can see this.`,
          kids: gt`Say whether this is made for kids.`,
          commercial_private: gt`A paid partnership can’t be posted where only you see it.`,
        }[problem];
};

const LINK = "underline underline-offset-2 hover:text-foreground";

/** The choices each platform wants a person to make for every post. None is made for them. */
export function PostChoices({
  account,
  options,
  error,
  retry,
  settings,
  titled,
  change,
}: {
  account: StudioChannelAccount;
  options: StudioChannelOptions | undefined;
  error: string | null;
  retry: () => void;
  settings: StudioPostSettings;
  /** Several videos each go out under their own name. */
  titled: boolean;
  change: (patch: StudioPostSettings) => void;
}) {
  const gt = useGT();
  const { channel } = account;
  if (!options)
    return error ? (
      <p role="alert" className="flex items-center gap-2">
        {error}
        <Button type="button" size="sm" variant="outline" onClick={retry}>{gt`Retry`}</Button>
      </p>
    ) : (
      <Activity />
    );
  const names: Record<string, string> = {
    PUBLIC_TO_EVERYONE: gt`Everyone`,
    MUTUAL_FOLLOW_FRIENDS: gt`Friends`,
    FOLLOWER_OF_CREATOR: gt`Followers`,
    SELF_ONLY: gt`Only me`,
    public: gt`Everyone`,
    unlisted: gt`Anyone with the link`,
    private: gt`Only me`,
  };
  const tick = (
    key: "comments" | "duet" | "stitch" | "ownBrand" | "paidPartnership" | "aiMade",
    label: string,
    allowed = true,
  ) => (
    <label className="flex items-center gap-2 has-disabled:opacity-50">
      <Checkbox
        disabled={!allowed}
        checked={allowed && settings[key] === true}
        onCheckedChange={(next) => change({ [key]: next })}
      />
      {label}
    </label>
  );
  return (
    <div className="grid gap-3 rounded-xl border bg-muted/30 p-3 text-sm">
      {channel === "youtube" && titled ? (
        <Input
          required
          maxLength={100}
          aria-label={gt`Title`}
          placeholder={gt`Title`}
          value={settings.title ?? ""}
          onChange={(event) => change({ title: event.target.value })}
        />
      ) : null}
      {options.privacy.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>{gt`Who can see it`}</span>
          <Choice
            size="sm"
            label={gt`Who can see it`}
            value={settings.privacy ?? ""}
            options={[
              ...(settings.privacy ? [] : [{ id: "", name: gt`Choose` }]),
              ...options.privacy.map((id) => ({ id, name: names[id] ?? id })),
            ]}
            onChange={(privacy) => {
              if (privacy) change({ privacy });
            }}
          />
        </div>
      ) : null}
      {channel === "youtube" ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>{gt`Made for kids`}</span>
          <Choice
            size="sm"
            label={gt`Made for kids`}
            value={settings.madeForKids === undefined ? "" : settings.madeForKids ? "yes" : "no"}
            options={[
              ...(settings.madeForKids === undefined ? [{ id: "", name: gt`Choose` }] : []),
              { id: "no", name: gt`No` },
              { id: "yes", name: gt`Yes` },
            ]}
            onChange={(next) => {
              if (next) change({ madeForKids: next === "yes" });
            }}
          />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {channel === "tiktok" ? (
          <>
            {tick("comments", gt`Allow comments`, options.comments)}
            {tick("duet", gt`Allow duets`, options.duet)}
            {tick("stitch", gt`Allow stitches`, options.stitch)}
          </>
        ) : null}
        {tick("aiMade", gt`Label as made with AI`)}
      </div>
      {channel === "tiktok" ? (
        <>
          <div className="grid gap-2">
            <span>{gt`Does this promote something?`}</span>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {tick("ownBrand", gt`Your own brand`)}
              {tick("paidPartnership", gt`Another brand, as a paid partnership`)}
            </div>
            {settings.ownBrand || settings.paidPartnership ? (
              <p className="text-xs text-muted-foreground">
                {settings.paidPartnership
                  ? gt`TikTok will label it “Paid partnership”.`
                  : gt`TikTok will label it “Promotional content”.`}
              </p>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {gt`By posting, you agree to TikTok’s`}{" "}
            {settings.paidPartnership ? (
              <>
                <a
                  className={LINK}
                  href="https://www.tiktok.com/legal/page/global/bc-policy/en"
                  target="_blank"
                  rel="noreferrer noopener"
                >{gt`Branded Content Policy`}</a>{" "}
                {gt`and`}{" "}
              </>
            ) : null}
            <a
              className={LINK}
              href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"
              target="_blank"
              rel="noreferrer noopener"
            >{gt`Music Usage Confirmation`}</a>
            {". "}
            {gt`It can take a few minutes to show on the profile.`}
          </p>
        </>
      ) : null}
    </div>
  );
}
