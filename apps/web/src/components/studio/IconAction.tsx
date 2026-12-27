import type { ReactNode } from "react";
import { Button, type ButtonSize, type ButtonVariant } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** A picture for a button, with its name on hover and for screen readers. */
export function IconAction({
  label,
  children,
  onClick,
  disabled,
  pressed,
  variant = "ghost-muted",
  size = "icon-sm",
}: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean | undefined;
  pressed?: boolean;
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          type="button"
          size={size}
          variant={variant}
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          {...(pressed === undefined
            ? {}
            : { "aria-pressed": pressed, "data-pressed": pressed ? "" : undefined })}
        >
          {children}
        </Button>
      }
    />
  );
}
