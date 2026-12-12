import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import type { useGT } from "gt-react";
import {
  AlarmClockIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotDashedIcon,
  MessageCircleQuestionIcon,
  ShieldQuestionIcon,
  UnplugIcon,
  UserRoundIcon,
} from "lucide-react";

import { cn } from "~/lib/utils";

// fork: chat tabs. The sidebar row and a chat tab show a thread's status through this one mapping.
const TOP_STATUS_ICONS = {
  connection: UnplugIcon,
  working: CircleDashedIcon,
  waiting: CircleDotDashedIcon,
  input: MessageCircleQuestionIcon,
  request: UserRoundIcon,
  approval: ShieldQuestionIcon,
  failed: CircleAlertIcon,
  done: CircleCheckIcon,
  woke: AlarmClockIcon,
} as const;

export function TopStatusIcon(props: { icon: keyof typeof TOP_STATUS_ICONS; className: string }) {
  const Icon = TOP_STATUS_ICONS[props.icon];
  return <Icon aria-hidden className={cn("shrink-0", props.className)} />;
}

export interface ThreadRowTopStatus {
  readonly label: string;
  readonly icon: keyof typeof TOP_STATUS_ICONS;
  readonly className: string;
}

/** What the row's status slot says: its words, icon and color. Null when nothing is worth saying. */
export function resolveThreadRowTopStatus(
  gt: ReturnType<typeof useGT>,
  input: {
    readonly status: ThreadListStatus;
    readonly isUnread: boolean;
    readonly isWoke: boolean;
    readonly goalActive: boolean;
  },
): ThreadRowTopStatus | null {
  const { status, isUnread, isWoke, goalActive } = input;
  const runStatus =
    status === "preparing" || status === "working"
      ? {
          label:
            status === "preparing"
              ? gt`Setting up`
              : goalActive
                ? gt({ context: "thread status: working on a goal" })`Goal`
                : gt({ context: "thread status" })`Working`,
          icon: "working" as const,
          className: "text-info-foreground",
        }
      : status === "waiting"
        ? {
            label: gt({ context: "thread status" })`Waiting`,
            icon: "waiting" as const,
            className: "text-muted-foreground",
          }
        : status === "approval"
          ? {
              label: gt({ context: "thread status: needs approval" })`Approval`,
              icon: "approval" as const,
              className: "text-warning-foreground",
            }
          : status === "input"
            ? {
                label: gt({ context: "thread status: needs user input" })`Input`,
                icon: "input" as const,
                className: "text-indigo-600 dark:text-indigo-300",
              }
            : status === "request"
              ? {
                  label: gt({ context: "thread status: guest request" })`Request`,
                  icon: "request" as const,
                  className: "text-guest-foreground",
                }
              : status === "limited"
                ? {
                    label: gt({ context: "thread status: usage limited" })`Limited`,
                    icon: "failed" as const,
                    className: "text-warning-foreground",
                  }
                : status === "failed"
                  ? {
                      label: gt({ context: "thread status" })`Failed`,
                      icon: "failed" as const,
                      className: "text-error-foreground",
                    }
                  : isWoke
                    ? {
                        label: gt({ context: "thread status: woke from snooze" })`Woke`,
                        icon: "woke" as const,
                        className: "text-warning-foreground",
                      }
                    : isUnread
                      ? {
                          label: gt({ context: "thread status" })`Done`,
                          icon: "done" as const,
                          className: "text-success-foreground",
                        }
                      : null;
  const topStatus =
    status === "connecting" || status === "reconnecting" || status === "offline"
      ? {
          label:
            status === "connecting"
              ? gt`Connecting`
              : status === "reconnecting"
                ? gt`Reconnecting`
                : gt`Offline`,
          icon: "connection" as const,
          className: "text-muted-foreground",
        }
      : runStatus;
  return topStatus;
}
