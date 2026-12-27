import * as Schema from "effect/Schema";
import {
  getLocalStorageItem,
  setLocalStorageItem,
  removeLocalStorageItem,
} from "../../hooks/useLocalStorage";
import type { useNewProject } from "./newProject";
export type Projects = ReturnType<typeof useNewProject>;
const coverKey = (projects: Pick<Projects, "environmentId">, id: string) =>
  "fieldwork:cover:" + projects.environmentId + ":" + id;
const Cover = Schema.String.check(Schema.isPattern(/^data:image\/webp;base64,/u));

export function companyCover(projects: Pick<Projects, "environmentId">, id: string) {
  try {
    return getLocalStorageItem(coverKey(projects, id), Cover);
  } catch {
    return null;
  }
}
export function saveCover(projects: Projects, id: string, src: string | null) {
  const key = coverKey(projects, id);
  if (src) setLocalStorageItem(key, src, Cover);
  else removeLocalStorageItem(key);
}
