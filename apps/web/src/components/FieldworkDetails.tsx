import type { ReactNode } from "react";
import styles from "./fieldwork.module.css";

type Place = "home" | "chats" | "studio" | "store";

/** Navigation and creator tools share a 20-unit grid. The mark takes its ink from its label. */
const marks = {
  home: (
    <>
      <path d="M1.75 13.25h16.5m-13 3h9.5M10 2v2M3.8 4.5l1.45 1.45m10.95-1.45-1.45 1.45M1.5 9l1.5.4M18.5 9l-1.5.4" />
      <path className={styles.face} d="M5.25 13.25v-1.1a4.75 4.75 0 0 1 9.5 0v1.1Z" />
    </>
  ),
  chats: (
    <>
      <path
        className={styles.face}
        d="M10 2.5c4.6 0 8 3.03 8 7.18 0 4.08-3.4 7.2-8 7.2-1.12 0-2.2-.2-3.12-.54L2.5 17.6l1.3-3.71A6.5 6.5 0 0 1 2 9.68C2 5.53 5.4 2.5 10 2.5Z"
      />
      <path className={styles.detail} d="M6.8 8.25h6.4m-6.4 3h4" />
    </>
  ),
  studio: (
    <>
      <path d="M3.3 14.2 1.62 5.42a1.55 1.55 0 0 1 1.23-1.8L12.4 1.8a1.5 1.5 0 0 1 1.76 1.26" />
      <rect className={styles.face} x="5.5" y="5.65" width="12.7" height="11.85" rx="2.1" />
      <path
        className={styles.detail}
        d="m10.75 9 4 2.6-4 2.55Z"
        fill="currentColor"
        strokeWidth=".85"
      />
    </>
  ),
  store: (
    <>
      <path
        className={styles.face}
        d="M3.5 8.8v7.2a1.6 1.6 0 0 0 1.6 1.6h9.8a1.6 1.6 0 0 0 1.6-1.6V8.8"
      />
      <path d="M4.4 2.6h11.2l2.3 4.6a2.6 2.6 0 0 1-5.2.5 2.7 2.7 0 0 1-5.4 0 2.6 2.6 0 0 1-5.2-.5Z" />
      <path className={styles.detail} d="M8 17.4v-4.2a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v4.2" />
    </>
  ),
  apps: (
    <>
      <rect x="2.5" y="2.5" width="5.8" height="5.8" rx="1.4" />
      <circle cx="14.6" cy="5.4" r="3" fill="currentColor" stroke="none" />
      <rect x="2.5" y="11.7" width="5.8" height="5.8" rx="1.4" />
      <rect x="11.7" y="11.7" width="5.8" height="5.8" rx="1.4" />
    </>
  ),
  brand: (
    <>
      <path d="M3.2 14.7V3.5a1 1 0 0 1 1-1h4.6a1 1 0 0 1 1 1v11.2a3.3 3.3 0 0 1-6.6 0Z" />
      <path d="m10 9.3 4.1-4.1a1 1 0 0 1 1.4 0l2.3 2.3a1 1 0 0 1 0 1.4l-7.9 7.9M6.5 14.4h.01" />
    </>
  ),
  presets: (
    <>
      <path d="M5.5 3H14a2 2 0 0 1 2 2v12.25L10.5 14l-5 3.25Z" />
      <path d="M2.5 6v10M8.5 6.5H13" />
    </>
  ),
  import: <path d="M10 2v10m-4-4 4 4 4-4M2.3 12v3a2 2 0 0 0 2 2h11.4a2 2 0 0 0 2-2v-3" />,
  schedule: (
    <>
      <rect x="2.5" y="4" width="15" height="13.5" rx="2.4" />
      <path d="M6 2v4m8-4v4M2.5 8h15m-10 4.75h5M10 10.25v5" />
    </>
  ),
};

export function FieldMark({ name }: { name: keyof typeof marks }) {
  return (
    <svg
      className={styles.mark}
      data-mark={name}
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {marks[name]}
    </svg>
  );
}

export function PlaceMark({ place }: { place: Place }) {
  return <FieldMark name={place} />;
}

export function Count({ children }: { children: ReactNode }) {
  return <span className={styles.count}>{children}</span>;
}
