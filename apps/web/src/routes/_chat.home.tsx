import { createFileRoute } from "@tanstack/react-router";

import { TodayPage } from "../components/studio/TodayPage";

export const Route = createFileRoute("/_chat/home")({
  component: TodayPage,
});
