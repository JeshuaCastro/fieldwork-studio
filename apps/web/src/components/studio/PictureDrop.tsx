import { useGT } from "gt-react";
import { ImagePlusIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { Reference } from "./IdeaBox";
import { useFileDrop } from "./useFileDrop";

const PICTURES = "image/png,image/jpeg,image/gif,image/webp";

export function PictureDrop({
  label,
  files,
  limit,
  change,
}: {
  label: string;
  files: ReadonlyArray<File>;
  limit: number;
  change: (files: ReadonlyArray<File>) => void;
}) {
  const gt = useGT();
  const [problem, setProblem] = useState("");
  const add = (incoming: ReadonlyArray<File>) => {
    if (incoming.some((file) => !PICTURES.split(",").includes(file.type)))
      return setProblem(gt`Add a PNG, JPEG, WebP or GIF picture.`);
    setProblem("");
    change(limit === 1 ? incoming.slice(0, 1) : [...files, ...incoming].slice(0, limit));
  };
  const { over, handlers } = useFileDrop(add);
  return (
    <div className="grid gap-2" {...handlers}>
      <label
        className={cn(
          "flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-foreground/20 p-3 text-sm has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-ring hover:bg-accent",
          over && "border-solid border-foreground bg-accent",
        )}
      >
        <ImagePlusIcon className="size-5 shrink-0 text-muted-foreground" />
        <span className="grid">
          {label}
          <span className="text-xs text-muted-foreground">{gt`Optional. Click or drop files here.`}</span>
        </span>
        <input
          type="file"
          className="sr-only"
          aria-label={label}
          accept={PICTURES}
          multiple={limit > 1}
          onChange={(event) => {
            add([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
      </label>
      {files.length ? (
        <div className="flex flex-wrap gap-1.5">
          {files.map((file, index) => (
            <Reference
              key={file.name + file.size + file.lastModified}
              file={file}
              remove={() => change(files.filter((_, i) => i !== index))}
            />
          ))}
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
