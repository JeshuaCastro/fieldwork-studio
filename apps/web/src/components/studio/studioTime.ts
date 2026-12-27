import type { Session } from "./useStudio";

/** Today where the client reports, which can be a different day than here. */
export const todayFor = (session: Session) => {
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The brand record owns the reporting time zone.
  const { client: brand } = session.campaign;
  return new Date().toLocaleDateString("sv-SE", { timeZone: brand.timezone });
};
export const asTime = (s: string) =>
  new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
