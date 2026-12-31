/**
 * Whether you're using a remote or keys, or a finger or mouse. The white ring that shows where you are
 * is for the first; with the second it would only sit on whatever the screen happened to start on.
 * What has the focus is the same either way, so the first arrow press goes on from there.
 */
import { isWebOS } from "./remote";

const noPointer = typeof matchMedia === "function" && matchMedia("(pointer: none)").matches;
/** A TV: LG webOS, a device with no touch or mouse (Android TV with a remote), or a browser that says it's a TV. */
export const onTV = isWebOS || noPointer || (typeof navigator !== "undefined" && /\bTV\b|AFT[A-Z]|BRAVIA|GoogleTV|SMART-TV|SmartTV/i.test(navigator.userAgent));

const KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab", "Enter", " "]);
const POINTER = "html[data-input=pointer]";
/** (Text boxes keep theirs: that one says where you're typing.) */
const CSS = `
${POINTER} :focus-visible:not(:hover):not(input):not(textarea),${POINTER} .Mui-focusVisible:not(:hover){outline:none!important}
${POINTER} button.tvc:focus-visible:not(:hover),${POINTER} [data-lift]:focus-visible:not(:hover){transform:none!important}
${POINTER} button.tvc:focus-visible:not(:hover)::after,${POINTER} [data-lift]:focus-visible:not(:hover)::after{opacity:0!important}
${POINTER} [data-testid=hero-play]:focus-visible:not(:hover){background-color:#fff!important}
.MuiTouchRipple-ripplePulsate{display:none}
`;

export function watchInput() {
  const set = (kind: "keys" | "pointer") => { if (document.documentElement.dataset.input !== kind) document.documentElement.dataset.input = kind; };
  // A TV starts with the ring: there it's the only thing that says where you are.
  set(onTV ? "keys" : "pointer");
  const el = document.createElement("style");
  el.textContent = CSS;
  document.head.appendChild(el);
  addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    const typing = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    if (typing ? e.key === "Tab" || e.key === "ArrowDown" || e.key === "ArrowUp" : KEYS.has(e.key)) set("keys");
  }, true);
  // Pressing, not moving: a page scrolling under a resting mouse counts as movement in some browsers.
  addEventListener("pointerdown", () => set("pointer"), true);
}
