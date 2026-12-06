import { useCallback, useEffect, useSyncExternalStore } from "react";
import { getLanguage, subscribeLanguage, setLanguage, localizeText } from "./core.js";
export { LANGUAGE_KEY, setLanguage } from "./core.js";
export function useTranslation() {
  const language = useSyncExternalStore(subscribeLanguage, getLanguage, () => "en");
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const t = useCallback((text) => language === "ru" ? localizeText(text) : text, [language]);
  return { t, language, setLanguage };
}
