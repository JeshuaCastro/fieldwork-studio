import { Link } from "@tanstack/react-router";
import { T } from "gt-react";

// Keep the same attribution visible on a new workspace and in the permanent license view.
export function FieldworkNotice({ licenses = false }: { licenses?: boolean }) {
  return (
    <p className="text-pretty text-xs leading-relaxed text-muted-foreground">
      <T>Fieldwork is an unofficial fork of T3 Code. It is not affiliated with, endorsed by or maintained by T3 Tools, Inc.</T>
      {licenses ? null : (
        <>
          {" "}
          <Link to="/settings/open-source-licenses" className="underline underline-offset-2 hover:text-foreground">
            <T>View licenses</T>
          </Link>
        </>
      )}
    </p>
  );
}
