import type { StudioComponent } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowUpIcon } from "lucide-react";
import { useState } from "react";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import type { StepProps } from "./StepControls";
import { PortChip } from "./StepInputs";

type Field = StudioComponent["fields"][number];

function GraphicField({ field, ...props }: StepProps & { field: Field }) {
  const { session, shot, step } = props;
  const saved = String(step.fields[field.id] ?? field.default);
  const [text, setText] = useState(saved);
  const save = (value: string) => {
    const next = field.kind === "number" ? Number(value) : value;
    if (value === saved || (field.kind === "number" && !Number.isFinite(next))) return;
    void session.edit({
      type: "node.update",
      shotId: shot.id,
      nodeId: step.id,
      patch: { fields: { ...step.fields, [field.id]: next } },
    });
  };
  if (field.kind === "choice")
    return (
      <Choice
        label={field.label}
        value={saved}
        options={field.choices.map((id) => ({ id, name: id }))}
        onChange={save}
      />
    );
  if (field.kind === "color")
    return (
      <input
        type="color"
        aria-label={field.label}
        value={text}
        disabled={shot.locked}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => save(text)}
        className="size-6 cursor-pointer rounded-full border bg-transparent p-0"
      />
    );
  return (
    <Input
      size="sm"
      type={field.kind}
      aria-label={field.label}
      placeholder={field.label}
      value={text}
      disabled={shot.locked}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => save(text)}
    />
  );
}

/** A graphic step: a template from the studio folder, its fields, and a button that draws it here. */
export function GraphicEditor(props: StepProps) {
  const gt = useGT();
  const { session, shot, step } = props;
  const { campaign: c, busy, run } = session;
  const template = c.components.find((item) => item.id === step.componentId);
  const small = (field: Field) => field.kind === "color" || field.kind === "choice";
  const field = (item: Field) => (
    <GraphicField key={[item.id, String(step.fields[item.id])].join("/")} {...props} field={item} />
  );
  return (
    <div className="grid gap-2">
      {template?.fields.filter((item) => !small(item)).map(field)}
      {template?.error ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {template.error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1">
        <Choice
          label={gt`Template`}
          value={step.componentId ?? ""}
          options={[
            ...(step.componentId === null ? [{ id: "", name: gt`Choose a template` }] : []),
            ...c.components,
          ]}
          onChange={(componentId) => {
            if (componentId)
              void session.edit({
                type: "node.component",
                shotId: shot.id,
                nodeId: step.id,
                componentId,
              });
          }}
        />
        <PortChip {...props} port="startFrame" />
        {template?.fields.filter(small).map(field)}
        <span className="ms-auto">
          <IconAction
            label={gt`Draw`}
            variant="glass"
            size="icon-sm-pill"
            disabled={busy || shot.locked || !template || template.error !== null}
            onClick={() =>
              void run({
                type: "component.render",
                campaignId: c.id,
                shotId: shot.id,
                nodeId: step.id,
              })
            }
          >
            {busy ? <Spinner size="sm" aria-hidden /> : <ArrowUpIcon />}
          </IconAction>
        </span>
      </div>
    </div>
  );
}
