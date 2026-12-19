import * as Layer from "effect/Layer";

import * as ForkBoardService from "./ForkBoardService.ts";
import * as ForkBotService from "./ForkBotService.ts";

export const layer = ForkBotService.layer.pipe(Layer.provideMerge(ForkBoardService.layer));
