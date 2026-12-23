import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/fonts/fonts.css";
import "./styles/tokens.css";
import "./styles/components.css";
import "./styles/app.css";
import "./styles/inventory.css";
import "./styles/usage.css";
import "./styles/imports.css";
import "./styles/auth.css";
import { App } from "./App";
import { locale } from "./i18n";

document.documentElement.lang = locale;
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
