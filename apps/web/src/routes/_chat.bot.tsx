import { createFileRoute } from "@tanstack/react-router";

import { BotPage } from "../fork/bot/BotPage";

export const Route = createFileRoute("/_chat/bot")({
  component: BotPage,
});
