import { createFileRoute } from "@tanstack/react-router";

import { ReviewPage } from "../components/review/ReviewPage";

export const Route = createFileRoute("/review")({
  component: ReviewPage,
});
