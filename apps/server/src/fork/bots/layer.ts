import * as Layer from "effect/Layer";

import * as ForkBoardIntakeService from "./ForkBoardIntakeService.ts";
import * as ForkBoardService from "./ForkBoardService.ts";
import * as ForkBotService from "./ForkBotService.ts";

export const layer = ForkBoardIntakeService.layer.pipe(
  Layer.provideMerge(ForkBotService.layer),
  Layer.provideMerge(ForkBoardService.layer),
);
