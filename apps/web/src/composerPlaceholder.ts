import { createContext } from "react";
import { msg } from "gt-react";

export const ComposerPlaceholderContext = createContext<string | null>(null);
export const DEFAULT_COMPOSER_PLACEHOLDER = msg("Describe an idea, plan a shot, or ask anything…");
