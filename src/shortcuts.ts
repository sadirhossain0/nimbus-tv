/** Nimbus TV's keyboard shortcuts, as the "Keyboard shortcuts" sheet lists them (computers only). */
import { altKey, hasKeyboard, isMac, modKey, type ShortcutGroup } from "@core/shortcutSheet";
import { canStayOnTop } from "./onTop";
import { isWebOS } from "./remote";

/** A computer with a keyboard (an LG TV's pointer remote isn't one). */
export const showShortcuts = () => hasKeyboard() && !isWebOS;

export function tvShortcuts(): ShortcutGroup[] {
  const app = !!(window as any).NimbusDesktop; // ⌘[, Alt+← and the mouse button are the desktop app's
  const macApp = app && isMac();
  return [
    {
      title: "Moving around",
      items: [
        { label: "Move between items", keys: [["←"], ["↑"], ["→"], ["↓"]] },
        { label: "Open or press", keys: [["Enter"]] },
        { label: "Back", keys: [["Esc"], ["Backspace"], ...(macApp ? [[modKey(), "["]] : []), ...(app ? [[altKey(), "←"]] : [])] },
        ...(macApp ? [{ label: "Back on the trackpad", keys: [["Swipe right with two fingers"]] }] : []),
        ...(app ? [{ label: "Back with the mouse", keys: [["Mouse back button"]] }] : []),
        { label: "Show this list", keys: [["?"]] },
      ],
    },
    {
      title: "Player",
      items: [
        { label: "Play or pause", keys: [["Space"], ["Enter"]] },
        { label: "Back or forward 10 seconds", keys: [["←"], ["→"]] },
        { label: "Go to the buttons", keys: [["↓"]] },
        { label: "Back to the picture", keys: [["↑"]] },
        { label: "Mute", keys: [["M"]] },
        { label: "Full screen", keys: [["F"]] },
        ...(canStayOnTop ? [{ label: "Always on top", keys: [["T"]] }] : []),
        { label: "Leave the player", keys: [["Esc"]] },
      ],
    },
  ];
}
