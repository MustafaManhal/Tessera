// Whether the shortcut modifier (Command on macOS, Ctrl on Windows) is held on its own for a moment: the tab strip then
// shows each tab's number shortcut, like Warp. Any other key, a click or leaving the window hides the hints again.
import { getPlatform } from "@tessera/ui";
import { useEffect, useState } from "react";

/** How long the modifier must be held alone before the hints show (a quick shortcut never flashes them). */
export const HOLD_MS = 450;

export function useModifierHeld(): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const key = getPlatform() === "mac" ? "Meta" : "Control";
    let timer: number | undefined;
    const reset = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
      setHeld(false);
    };
    const onDown = (event: KeyboardEvent) => {
      if (event.key === key && !event.repeat && !event.shiftKey && !event.altKey) {
        reset();
        timer = window.setTimeout(() => setHeld(true), HOLD_MS);
      } else if (event.key !== key) reset();
    };
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", reset, true);
    window.addEventListener("pointerdown", reset, true);
    window.addEventListener("blur", reset);
    return () => {
      reset();
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", reset, true);
      window.removeEventListener("pointerdown", reset, true);
      window.removeEventListener("blur", reset);
    };
  }, []);
  return held;
}
