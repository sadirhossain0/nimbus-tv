/** "Always on top": the window stays over the others while something plays (Windows, Mac and Linux apps). */
import { NS } from "@config";
import { useEffect, useState } from "react";

/** What the app shell provides, where the system lets an app do it (on Linux, not with Wayland). */
const shell: { set(on: boolean): void } | undefined = (window as any).NimbusDesktop?.onTop;
export const canStayOnTop = !!shell;

const KEY = `${NS}-on-top`;
let letGo: ReturnType<typeof setTimeout> | undefined;

/** For the player: whether it stays on top, and the switch. The choice is kept for the next film. */
export function useOnTop(): [boolean, () => void] {
  const [on, setOn] = useState(() => canStayOnTop && localStorage.getItem(KEY) === "1");
  useEffect(() => {
    if (!on) return;
    clearTimeout(letGo);
    shell!.set(true);
    // The next episode is a new player: the window isn't let go in between.
    return () => { letGo = setTimeout(() => shell!.set(false), 400); };
  }, [on]);
  return [on, () => {
    localStorage.setItem(KEY, on ? "0" : "1");
    setOn(!on);
  }];
}
