// fork: shared source labels for the selected thread search result.
import type { OrchestrationV2SearchThreadResult } from "@t3tools/contracts";
import type { Translator } from "./store.ts";

export function toolFindLabel(
  t: Translator,
  tool: NonNullable<OrchestrationV2SearchThreadResult["match"]>["tool"],
) {
  switch (tool?.kind) {
    case "command":
      return t("Command");
    case "output":
      return t("Command output");
    case "dynamic":
      return tool.name || t("Tool results");
    case "file":
      return t("File search results");
    case "web":
      return t("Web search results");
    default:
      return t("Messages", undefined, "find scope");
  }
}
