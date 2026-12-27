import { ArrowUpIcon } from "lucide-react";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";

export function StudioSend({
  label,
  disabled,
  working,
  onClick,
}: {
  label: string;
  disabled: boolean;
  working?: boolean;
  onClick?: () => void;
}) {
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          type={onClick ? "button" : "submit"}
          size="icon-sm-pill"
          variant="send"
          aria-label={label}
          disabled={disabled || working}
          onClick={onClick}
        >
          {working ? <Spinner size="sm" aria-hidden /> : <ArrowUpIcon />}
        </Button>
      }
    />
  );
}
