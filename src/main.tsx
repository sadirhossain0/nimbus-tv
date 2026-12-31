import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { watchInput } from "./input";
// The tall, narrow banner type of the new looks (SIL Open Font License, bundled: no web request).
import "@fontsource/bebas-neue/latin-400.css";
import "@fontsource/bebas-neue/latin-ext-400.css";
import { installProblemHooks } from "@core/problems";

installProblemHooks();
watchInput();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// For the native app that will take this one's place. Not needed to show anything, so it comes later.
setTimeout(
  () =>
    void Promise.all([import("@core/carryOver"), import("./carry")])
      .then(([shared, own]) => { own.installTvCarry(); shared.installCarryOver(); })
      .catch(() => {}),
  5000,
);
