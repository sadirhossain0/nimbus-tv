import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
// The tall, narrow banner type of the new looks (SIL Open Font License, bundled: no web request).
import "@fontsource/bebas-neue/latin-400.css";
import "@fontsource/bebas-neue/latin-ext-400.css";
import { installProblemHooks } from "@core/problems";

installProblemHooks();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
