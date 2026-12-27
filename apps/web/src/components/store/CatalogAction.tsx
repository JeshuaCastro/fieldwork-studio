import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { FileSpreadsheetIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useEnvironmentScope } from "../../state/session";
import type { useNewProject } from "../studio/newProject";
import { Activity } from "../studio/StudioLoading";
import { Button } from "../ui/button";

const ImportCatalog = lazy(() => import("./ImportCatalog"));

export function CatalogAction({
  projects,
  compact = false,
}: {
  projects: ReturnType<typeof useNewProject>;
  compact?: boolean;
}) {
  const gt = useGT();
  const [active, setActive] = useState(false);
  const allowed = useEnvironmentScope(projects.environmentId, AuthOrchestrationOperateScope);
  if (!allowed) return null;
  return (
    <>
      <Button
        variant={compact ? "ghost-muted" : "outline"}
        size={compact ? "sm" : "default"}
        disabled={projects.opening}
        onClick={() => setActive(true)}
      >
        <FileSpreadsheetIcon />
        {gt`Import products`}
      </Button>
      {active ? (
        <Suspense fallback={<Activity />}>
          <ImportCatalog projects={projects} close={() => setActive(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
