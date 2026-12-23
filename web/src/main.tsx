import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/fonts/fonts.css";
import "./styles/tokens.css";
import "./styles/components.css";
import "./styles/app.css";
import "./styles/inventory.css";
import "./styles/usage.css";
import "./styles/ams.css";
import "./styles/imports.css";
import "./styles/auth.css";
import "./styles/shell.css";
import "./styles/panels.css";
import "./styles/overview.css";
import { App } from "./App";
import { locale } from "./i18n";
import { applyAppearance } from "./shell/appearance";

document.documentElement.lang = locale;
applyAppearance();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
