// fork: whether the composer's context details show what the context is made of, kept on this device.
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

export function useContextBreakdownOpen() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const open =
    AsyncResult.isSuccess(preferences) && preferences.value.contextBreakdownOpen === true;
  const setOpen = (next: boolean) => void save({ contextBreakdownOpen: next });
  return { open, setOpen } as const;
}
