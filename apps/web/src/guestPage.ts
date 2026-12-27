import { REVIEW_PAGE_PATH } from "@t3tools/contracts";

/** The page a guest link opens. It shows one shared thread to a browser with no T3 session. */
export const GUEST_PAGE_PATH = "/guest";

/** Pages for people outside, in a browser with no session here. */
export const isOutsidePath = (pathname: string) =>
  pathname === GUEST_PAGE_PATH || pathname === REVIEW_PAGE_PATH;

export function isGuestPage(): boolean {
  return isOutsidePath(window.location.pathname);
}
