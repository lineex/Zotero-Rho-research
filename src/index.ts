declare const Zotero: any;

const ADDON_ID = "rho-zotero@yulab-smu.top";
const PREF = "extensions.zotero.rhoZotero.url";
const DEFAULT_URL = "http://127.0.0.1:57881/";
const MENU_MARKER = '[data-zotero-rho-research="true"]';

class ZoteroRhoResearchPlugin {
  private menuManagerRegistered = false;

  hooks = {
    onStartup: async () => {
      await Zotero.uiReadyPromise;
      this.registerMenuManager();
      Zotero.getMainWindows().forEach((win: any) => this.addMenuFallback(win));
    },
    onMainWindowLoad: async (win: Window) => this.addMenuFallback(win),
    onMainWindowUnload: async (win: Window) => this.removeMenuFallback(win),
    onShutdown: async () => {
      if (this.menuManagerRegistered) Zotero.MenuManager.unregisterMenu(ADDON_ID);
      this.menuManagerRegistered = false;
      Zotero.getMainWindows().forEach((win: any) => this.removeMenuFallback(win));
    },
  };

  private registerMenuManager() {
    try {
      Zotero.MenuManager.registerMenu({
        menuID: ADDON_ID,
        pluginID: ADDON_ID,
        target: "main/menubar/tools",
        menus: [
          { menuType: "menuitem", l10nID: "zoteroRhoResearch-menu-workbench", onCommand: () => this.openWorkbench() },
          { menuType: "menuitem", l10nID: "zoteroRhoResearch-menu-configure", onCommand: () => this.configureWorkbench() },
        ],
      });
      this.menuManagerRegistered = true;
      Zotero.debug("Zotero Rho Research: MenuManager entries registered");
    } catch (error) {
      Zotero.debug(`Zotero Rho Research: MenuManager registration failed: ${error}`);
    }
  }

  private addMenuFallback(win: any) {
    try {
      const popup = win.document.getElementById("menu_ToolsPopup");
      if (!popup || popup.querySelector(MENU_MARKER)) return;
      const fragment = win.MozXULElement.parseXULToFragment(`
        <menuseparator data-zotero-rho-research="true" />
        <menuitem data-zotero-rho-research="true" label="Rho Research Workbench" />
        <menuitem data-zotero-rho-research="true" label="Set Rho service URL…" />
      `);
      const [, openItem, configureItem] = Array.from(fragment.children) as any[];
      openItem.addEventListener("command", () => this.openWorkbench());
      configureItem.addEventListener("command", () => this.configureWorkbench());
      popup.appendChild(fragment);
      Zotero.debug("Zotero Rho Research: direct Tools menu entries installed");
    } catch (error) {
      Zotero.debug(`Zotero Rho Research: direct Tools menu registration failed: ${error}`);
    }
  }

  private removeMenuFallback(win: any) {
    win.document.querySelectorAll(MENU_MARKER).forEach((node: Element) => node.remove());
  }

  private getURL(): string {
    return String(Zotero.Prefs.get(PREF, true) || DEFAULT_URL);
  }

  private openWorkbench() {
    Zotero.getMainWindow().openDialog(
      "chrome://zoteroRhoResearch/content/window.xhtml",
      "zotero-rho-research-workbench",
      "chrome,centerscreen,resizable,dialog=no,width=1280,height=850",
      this.getURL(),
    );
  }

  private configureWorkbench() {
    const win = Zotero.getMainWindow();
    const value = win.prompt("Rho service URL", this.getURL());
    if (value === null) return;
    try {
      const url = new URL(value.trim());
      if (!["http:", "https:"].includes(url.protocol)) throw new Error("scheme");
      Zotero.Prefs.set(PREF, url.href.replace(/#.*$/, ""), true);
      this.openWorkbench();
    } catch {
      win.alert("Enter a valid http:// or https:// Rho service URL.");
    }
  }
}

Zotero.ZoteroRhoResearch = new ZoteroRhoResearchPlugin();
