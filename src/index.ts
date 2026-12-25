declare const Zotero: any;
declare const Components: any;

const ADDON_ID = "rho-zotero@yulab-smu.top";
const PREF = "extensions.zotero.rhoZotero.url";
const DEFAULT_URL = "http://127.0.0.1:57881/";
const MENU_MARKER = '[data-zotero-rho-research="true"]';

class ZoteroRhoResearchPlugin {
  private menuManagerRegistered = false;

  /** Public bridge for Rho integrations that need live Zotero library access.
   * All calls stay in Zotero's privileged process; web content receives only
   * explicitly serialized data returned by these methods.
   */
  api = {
    version: 1,
    getSelectedItems: () => this.serializeItems(Zotero.getActiveZoteroPane().getSelectedItems()),
    getItem: (itemID: number) => {
      const item = Zotero.Items.get(itemID);
      return item ? this.serializeItems([item])[0] : null;
    },
    searchItems: async (query: string, limit = 100) => {
      const search = new Zotero.Search();
      search.libraryID = Zotero.Libraries.userLibraryID;
      search.addCondition("quicksearch-titleCreatorYear", "contains", String(query || ""));
      const ids = await search.search();
      return this.serializeItems(Zotero.Items.get(ids.slice(0, Math.max(1, Math.min(limit, 500)))));
    },
    getCollections: () => Zotero.Collections.getByLibrary(Zotero.Libraries.userLibraryID).map((c: any) => ({
      id: c.id, key: c.key, name: c.name, parentID: c.parentID, libraryID: c.libraryID,
    })),
    createNote: async (parentItemID: number, html: string) => {
      const parent = Zotero.Items.get(parentItemID);
      if (!parent || !parent.isRegularItem()) throw new Error("A regular Zotero item is required");
      const note = new Zotero.Item("note");
      note.libraryID = parent.libraryID;
      note.parentID = parent.id;
      note.setNote(String(html || ""));
      await note.saveTx();
      return { id: note.id, key: note.key, parentID: note.parentID, libraryID: note.libraryID };
    },
    openItem: (itemID: number) => {
      const item = Zotero.Items.get(itemID);
      if (!item) return false;
      Zotero.getActiveZoteroPane().selectItem(itemID);
      return true;
    },
  };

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
          { menuType: "menuitem", l10nID: "zoteroRhoResearch-menu-copy-selection", onCommand: () => this.copySelection() },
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
        <menuitem data-zotero-rho-research="true" label="Copy selected Zotero items as JSON" />
        <menuitem data-zotero-rho-research="true" label="Set Rho service URL…" />
      `);
      const [, openItem, copyItem, configureItem] = Array.from(fragment.children) as any[];
      openItem.addEventListener("command", () => this.openWorkbench());
      copyItem.addEventListener("command", () => this.copySelection());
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

  private serializeItems(items: any[]) {
    return items.filter((item: any) => item && !item.isFeedItem?.()).map((item: any) => ({
      id: item.id,
      key: item.key,
      libraryID: item.libraryID,
      itemType: item.itemType,
      title: item.getField("title"),
      creators: item.getCreators().map((creator: any) => ({ ...creator })),
      date: item.getField("date"),
      DOI: item.getField("DOI"),
      ISBN: item.getField("ISBN"),
      url: item.getField("url"),
      abstractNote: item.getField("abstractNote"),
      tags: item.getTags().map((tag: any) => tag.tag),
      collections: [...item.getCollections()],
      isNote: item.isNote(),
      isAttachment: item.isAttachment(),
    }));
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

  private copySelection() {
    const win = Zotero.getMainWindow();
    const items = this.api.getSelectedItems();
    if (!items.length) {
      win.alert("Select one or more Zotero items first.");
      return;
    }
    const clipboard = Components.classes["@mozilla.org/widget/clipboardhelper;1"]
      .getService(Components.interfaces.nsIClipboardHelper);
    clipboard.copyString(JSON.stringify({ source: "Zotero", schemaVersion: 1, items }, null, 2));
    win.alert(`Copied ${items.length} Zotero item(s) as JSON.`);
  }
}

Zotero.ZoteroRhoResearch = new ZoteroRhoResearchPlugin();
