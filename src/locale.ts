import { ADDON_REF } from "./constants";

declare const Localization: any;

let l10nInstance: any = null;

export function initLocale(): void {
  try {
    const win = typeof Localization === "undefined" ? null : Localization;
    if (win) {
      l10nInstance = new win(
        [
          `${ADDON_REF}-addon.ftl`,
          `${ADDON_REF}-mainWindow.ftl`,
          `${ADDON_REF}-preferences.ftl`,
        ],
        true,
      );
    }
  } catch {
    l10nInstance = null;
  }
}

export function injectWindowFTL(win: any): void {
  try {
    win?.MozXULElement?.insertFTLIfNeeded?.(`${ADDON_REF}-addon.ftl`);
    win?.MozXULElement?.insertFTLIfNeeded?.(`${ADDON_REF}-mainWindow.ftl`);
    win?.MozXULElement?.insertFTLIfNeeded?.(`${ADDON_REF}-preferences.ftl`);
  } catch {
    // Graceful fallback if Fluent API unavailable
  }
}

export function getString(
  id: string,
  args?: Record<string, string | number>,
  fallback?: string,
): string {
  const fullId = id.startsWith(`${ADDON_REF}-`) ? id : `${ADDON_REF}-${id}`;
  try {
    if (!l10nInstance) initLocale();
    const formatted = l10nInstance?.formatMessagesSync?.([{ id: fullId, args }])?.[0];
    if (formatted) {
      if (formatted.value) return String(formatted.value);
      const labelAttr = formatted.attributes?.find?.((a: any) => a.name === "label");
      if (labelAttr?.value) return String(labelAttr.value);
      const tipAttr = formatted.attributes?.find?.((a: any) => a.name === "tooltiptext");
      if (tipAttr?.value) return String(tipAttr.value);
    }
  } catch {
    // Fall through to fallback
  }
  return fallback || fullId;
}
