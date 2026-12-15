// fork: a small badge naming the subscription tier Google reports for an Antigravity account.
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";

const planColors = {
  "Ultra Lite": { background: "bg-blue-100", text: "text-blue-800" },
  Ultra: { background: "bg-amber-200", text: "text-amber-950" },
  default: { background: "bg-subtle", text: "text-foreground-muted" },
};

/** Same size and shape as the "In use" / "Current" pill beside it; no badge for an unnamed tier. */
export function PlanBadge({
  plan,
  textRole,
}: {
  readonly plan: string | null | undefined;
  /** The text role the neighbouring pill uses, so both read at one size. */
  readonly textRole?: "footnote";
}) {
  if (!plan) return null;
  const colors = planColors[plan === "Ultra Lite" || plan === "Ultra" ? plan : "default"];
  return (
    <View className={`max-w-24 shrink rounded px-1.5 py-0.5 ${colors.background}`}>
      <Text
        numberOfLines={1}
        {...(textRole === undefined ? {} : { textRole })}
        className={textRole === undefined ? `text-xs font-t3-medium ${colors.text}` : colors.text}
      >
        {plan}
      </Text>
    </View>
  );
}
