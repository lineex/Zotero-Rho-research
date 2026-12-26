import { ADDON_REF, getSettings, WORKSPACE_URL } from "../constants";
import { getString } from "../locale";

declare const Zotero: any;
declare const Services: any;

let activeTabID: string | null = null;

export function findWorkbenchWindow(): any | null {
  try {
    const win = Services?.wm?.getMostRecentWindow?.("zotero-rho-research-workbench");
    if (win && !win.closed) return win;
    const enumerator = Services?.wm?.getEnumerator?.(null);
    while (enumerator?.hasMoreElements?.()) {
      const w = enumerator.getNext();
      if (w?.document?.documentElement?.id === "zotero-rho-research-window" && !w.closed) {
        return w;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function injectBridgeIntoBrowser(browser: any): void {
  const apply = () => {
    try {
      const cw = browser?.contentWindow;
      if (cw && Zotero?.ZoteroRhoResearch) {
        cw.Zotero = Zotero;
        cw.ZoteroRhoResearch = Zotero.ZoteroRhoResearch;
        if (typeof cw.__rhoBootWorkspace === "function") {
          cw.__rhoBootWorkspace(Zotero, Zotero.ZoteroRhoResearch);
        }
      }
    } catch (err) {
      Zotero.debug(`Zotero-Rho-research bridge inject failed: ${err}`);
    }
  };
  apply();
  try {
    browser.addEventListener("DOMContentLoaded", apply, true);
    browser.addEventListener("load", apply, true);
  } catch {
    // ignore
  }
}

function openWorkbenchWindow(): void {
  const existing = findWorkbenchWindow();
  if (existing) {
    existing.focus?.();
    return;
  }
  const win = Zotero.getMainWindow?.();
  const opened = win?.openDialog?.(
    `chrome://${ADDON_REF}/content/window.xhtml`,
    "zotero-rho-research-workbench",
    "chrome,centerscreen,resizable,dialog=no,width=1380,height=880",
  );
  if (opened) {
    const wire = () => {
      try {
        const b = opened.document?.getElementById?.("rho-native-workspace");
        if (b) injectBridgeIntoBrowser(b);
      } catch {
        // ignore
      }
    };
    try {
      opened.addEventListener?.("load", wire, { once: true });
      opened.addEventListener?.("DOMContentLoaded", wire, { once: true });
    } catch {
      // ignore
    }
    wire();
  }
}

function openWorkbenchTab(): boolean {
  try {
    const tabs = Zotero.getMainWindow?.()?.Zotero_Tabs;
    if (!tabs?.add) return false;
    if (activeTabID && tabs._tabs?.some?.((t: any) => t.id === activeTabID)) {
      tabs.select(activeTabID);
      return true;
    }
    const { id, container } = tabs.add({
      type: "rho-research",
      title: getString("addon-name", undefined, "Zotero-Rho-research"),
      select: true,
      onClose: () => {
        if (activeTabID === id) activeTabID = null;
      },
    });
    activeTabID = id;
    container.style.display = "flex";
    container.style.flexDirection = "column";
    container.style.width = "100%";
    container.style.height = "100%";
    container.style.overflow = "hidden";
    const doc = container.ownerDocument;
    const browser = doc.createXULElement("browser");
    browser.setAttribute("id", `rho-tab-workspace-${id}`);
    browser.setAttribute("type", "chrome");
    browser.setAttribute("disableglobalhistory", "true");
    browser.setAttribute("flex", "1");
    browser.style.width = "100%";
    browser.style.height = "100%";
    browser.style.minHeight = "0";
    browser.style.border = "0";
    browser.style.flex = "1 1 auto";
    injectBridgeIntoBrowser(browser);
    browser.setAttribute("src", WORKSPACE_URL);
    container.appendChild(browser);
    return true;
  } catch (err) {
    Zotero.debug(`Zotero-Rho-research tab open fallback to window: ${err}`);
    return false;
  }
}

export function closeWorkbenchResources(): void {
  const existing = findWorkbenchWindow();
  if (existing && !existing.closed) {
    try {
      existing.close();
    } catch {
      // ignore
    }
  }
  if (activeTabID) {
    try {
      const tabs = Zotero.getMainWindow?.()?.Zotero_Tabs;
      if (tabs?.close && tabs._tabs?.some?.((t: any) => t.id === activeTabID)) {
        tabs.close(activeTabID);
      }
    } catch {
      // ignore
    }
    activeTabID = null;
  }
}

export function openWorkbench(): void {
  if (getSettings().openMode === "tab") {
    if (openWorkbenchTab()) return;
  }
  openWorkbenchWindow();
}

export function openSettingsPane(): void {
  try {
    const win = Zotero.getMainWindow?.();
    if (typeof win?.ZoteroPane?.openPreferences === "function") {
      win.ZoteroPane.openPreferences(`zotero-prefpane-${ADDON_REF}`);
      return;
    }
    if (typeof Zotero.Utilities?.Internal?.openPreferences === "function") {
      Zotero.Utilities.Internal.openPreferences(`zotero-prefpane-${ADDON_REF}`);
      return;
    }
    win?.openPreferences?.(`zotero-prefpane-${ADDON_REF}`);
  } catch (err) {
    Zotero.debug(`Rho Research openSettingsPane failed: ${err}`);
  }
}
