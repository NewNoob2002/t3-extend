import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ForkBoardIntakeService from "./ForkBoardIntakeService.ts";
import * as ForkBoardService from "./ForkBoardService.ts";
import * as ForkBotService from "./ForkBotService.ts";

export const layer = Layer.effectDiscard(
  ForkBoardIntakeService.ForkBoardIntakeService.pipe(Effect.flatMap((intake) => intake.start())),
).pipe(
  Layer.provideMerge(ForkBoardIntakeService.layer),
  Layer.provideMerge(ForkBotService.layer),
  Layer.provideMerge(ForkBoardService.layer),
);
