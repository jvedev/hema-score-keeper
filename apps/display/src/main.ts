import { setLocale, t } from "@hema/ui/i18n";
import "@hema/ui/display-view";
import { DisplayScreen, keepAwake, tokenFromPath } from "./display-screen";
import "./display.css";

// A screen has nobody to pick a language: it follows the device's browser language.
setLocale(navigator.language.toLowerCase().startsWith("nl") ? "nl" : "en");

const token = tokenFromPath(window.location.pathname);
if (token === null) {
  document.body.className = "display-page display-hall";
  const message = document.createElement("p");
  message.className = "display-message";
  message.textContent = t("display.linkInvalid");
  document.body.replaceChildren(message);
} else {
  new DisplayScreen(import.meta.env.VITE_API_BASE_URL ?? "/api/v1", token, (key) => t(key as Parameters<typeof t>[0])).start();
  keepAwake();
}
