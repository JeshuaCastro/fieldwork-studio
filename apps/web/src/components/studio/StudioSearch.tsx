import { SearchIcon, XIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useRef } from "react";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { IconAction } from "./IconAction";

export function StudioSearch({
  label,
  placeholder = label,
  value,
  change,
}: {
  label: string;
  placeholder?: string;
  value: string;
  change: (next: string) => void;
}) {
  const gt = useGT();
  const input = useRef<HTMLInputElement>(null);
  return (
    <InputGroup>
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        ref={input}
        role="searchbox"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => change(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value && !event.nativeEvent.isComposing) {
            event.stopPropagation();
            event.preventDefault();
            change("");
          }
        }}
      />
      {value ? (
        <InputGroupAddon align="inline-end">
          <IconAction
            size="icon-xs-pill"
            label={gt`Clear search`}
            onClick={() => {
              change("");
              input.current?.focus();
            }}
          >
            <XIcon />
          </IconAction>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  );
}
