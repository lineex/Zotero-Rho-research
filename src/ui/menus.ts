import { ADDON_ID, ADDON_REF, ICON_MONO } from "../constants";
import { describeBridge } from "../bridge";
import {
  copyItemsFormatted,
  copyToClipboard,
  exportItemsWithFilePicker,
  getCollectionRegularItems,
  getSelectedCollection,
  getSelectedRawItems,
} from "../exporters";
import { getString } from "../locale";
import { addItemsToProject, createProject, linkCollectionToProject } from "../runtime/store";
import { showToast } from "../toast";
import { toggleSidePanel } from "./sidePanel";
import { openSettingsPane, openWorkbench } from "./workbench";

declare const Zotero: any;

const FALLBACK_MARKER = '[data-zotero-rho-research-fallback="true"]';
const REGISTERED_MENU_IDS: string[] = [];
let usedMenuManager = false;

function resolveItems(context?: any): any[] {
  if (Array.isArray(context?.items) && context.items.length) return context.items;
  return getSelectedRawItems();
}

function resolveCollection(context?: any): any | null {
  return context?.collection || getSelectedCollection();
}

async function addSelectionToActiveProject(rawItems: any[]): Promise<void> {
  const keys = rawItems.filter((i) => i?.isRegularItem?.()).map((i) => i.key);
  if (!keys.length) {
    showToast(getString("toast-no-selection", undefined, "请先选择一个或多个常规文献条目。"), "info");
    return;
  }
  const added = await addItemsToProject(keys);
  showToast(
    added > 0
      ? getString("toast-added-project", { count: added }, `已添加 ${added} 条文献到当前研究项目。`)
      : getString("toast-already-project", undefined, "所选文献已在当前研究项目中。"),
    "success",
  );
}

async function createProjectFromCollection(col: any | null): Promise<void> {
  if (!col) {
    showToast(getString("toast-no-collection", undefined, "请先选择一个分类。"), "info");
    return;
  }
  const regular = getCollectionRegularItems(col).filter((i) => i.isRegularItem?.());
  const keys = regular.map((i) => i.key);
  const proj = await createProject(col.name, `创建自 Zotero 分类「${col.name}」`, keys, "", true);
  if (col.key) await linkCollectionToProject(col.key, proj.id);
  showToast(
    getString("toast-created-project", { name: col.name, count: keys.length }, `已创建研究项目「${col.name}」（${keys.length} 篇文献）。`),
    "success",
  );
  openWorkbench();
}

export function registerMenus(): void {
  unregisterMenus();
  const hasMM = typeof Zotero.MenuManager?.registerMenu === "function";
  if (hasMM) {
    try {
      const toolsId = Zotero.MenuManager.registerMenu({
        menuID: `${ADDON_REF}-tools-menu`,
        pluginID: ADDON_ID,
        target: "main/menubar/tools",
        menus: [
          { menuType: "separator" },
          {
            menuType: "menuitem",
            l10nID: `${ADDON_REF}-menu-workbench`,
            icon: ICON_MONO,
            onCommand: () => openWorkbench(),
          },
          {
            menuType: "menuitem",
            l10nID: `${ADDON_REF}-menu-toggle-sidepanel`,
            onCommand: () => toggleSidePanel(),
          },
          {
            menuType: "menuitem",
            l10nID: `${ADDON_REF}-menu-add-project`,
            onCommand: () => void addSelectionToActiveProject(getSelectedRawItems()),
          },
          {
            menuType: "submenu",
            l10nID: `${ADDON_REF}-menu-export`,
            icon: ICON_MONO,
            menus: [
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-copy-json`,
                onCommand: () => void copyItemsFormatted(getSelectedRawItems(), "json"),
              },
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-copy-markdown`,
                onCommand: () => void copyItemsFormatted(getSelectedRawItems(), "md"),
              },
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-copy-bibtex`,
                onCommand: () => void copyItemsFormatted(getSelectedRawItems(), "bibtex"),
              },
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-copy-citekey`,
                onCommand: () => void copyItemsFormatted(getSelectedRawItems(), "citekey"),
              },
              { menuType: "separator" },
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-export-file`,
                onCommand: () => void exportItemsWithFilePicker(getSelectedRawItems(), "json"),
              },
            ],
          },
          {
            menuType: "menuitem",
            l10nID: `${ADDON_REF}-menu-copy-bridge-info`,
            onCommand: () => {
              copyToClipboard(JSON.stringify(describeBridge(), null, 2));
              showToast(getString("toast-copied-bridge", undefined, "已复制可选本地接口信息。"), "success");
            },
          },
          {
            menuType: "menuitem",
            l10nID: `${ADDON_REF}-menu-open-settings`,
            onCommand: () => openSettingsPane(),
          },
        ],
      });
      REGISTERED_MENU_IDS.push(toolsId || `${ADDON_REF}-tools-menu`);

      const itemId = Zotero.MenuManager.registerMenu({
        menuID: `${ADDON_REF}-item-menu`,
        pluginID: ADDON_ID,
        target: "main/library/item",
        menus: [
          { menuType: "separator" },
          {
            menuType: "submenu",
            l10nID: `${ADDON_REF}-menu-export`,
            icon: ICON_MONO,
            menus: [
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-add-project`,
                onCommand: (_ev: any, ctx: any) => void addSelectionToActiveProject(resolveItems(ctx)),
              },
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-workbench`,
                onCommand: () => openWorkbench(),
              },
              { menuType: "separator" },
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-copy-json`,
                onCommand: (_ev: any, ctx: any) => void copyItemsFormatted(resolveItems(ctx), "json"),
              },
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-copy-markdown`,
                onCommand: (_ev: any, ctx: any) => void copyItemsFormatted(resolveItems(ctx), "md"),
              },
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-copy-bibtex`,
                onCommand: (_ev: any, ctx: any) => void copyItemsFormatted(resolveItems(ctx), "bibtex"),
              },
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-copy-citekey`,
                onCommand: (_ev: any, ctx: any) => void copyItemsFormatted(resolveItems(ctx), "citekey"),
              },
              { menuType: "separator" },
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-export-file`,
                onCommand: (_ev: any, ctx: any) => void exportItemsWithFilePicker(resolveItems(ctx), "json"),
              },
            ],
          },
        ],
      });
      REGISTERED_MENU_IDS.push(itemId || `${ADDON_REF}-item-menu`);

      const colId = Zotero.MenuManager.registerMenu({
        menuID: `${ADDON_REF}-collection-menu`,
        pluginID: ADDON_ID,
        target: "main/library/collection",
        menus: [
          { menuType: "separator" },
          {
            menuType: "submenu",
            l10nID: `${ADDON_REF}-menu-export`,
            icon: ICON_MONO,
            menus: [
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-new-project-collection`,
                onCommand: (_ev: any, ctx: any) => void createProjectFromCollection(resolveCollection(ctx)),
              },
              { menuType: "separator" },
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-export-collection-json`,
                onCommand: (_ev: any, ctx: any) => {
                  const col = resolveCollection(ctx);
                  if (!col) {
                    showToast(getString("toast-no-collection", undefined, "请先选择一个分类。"), "info");
                    return;
                  }
                  void exportItemsWithFilePicker(getCollectionRegularItems(col), "json", `collection-${col.name}`, col.name);
                },
              },
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-export-collection-md`,
                onCommand: (_ev: any, ctx: any) => {
                  const col = resolveCollection(ctx);
                  if (!col) {
                    showToast(getString("toast-no-collection", undefined, "请先选择一个分类。"), "info");
                    return;
                  }
                  void exportItemsWithFilePicker(getCollectionRegularItems(col), "md", `collection-${col.name}`, col.name);
                },
              },
              {
                menuType: "menuitem",
                l10nID: `${ADDON_REF}-menu-export-collection-bib`,
                onCommand: (_ev: any, ctx: any) => {
                  const col = resolveCollection(ctx);
                  if (!col) {
                    showToast(getString("toast-no-collection", undefined, "请先选择一个分类。"), "info");
                    return;
                  }
                  void exportItemsWithFilePicker(getCollectionRegularItems(col), "bibtex", `collection-${col.name}`, col.name);
                },
              },
            ],
          },
        ],
      });
      REGISTERED_MENU_IDS.push(colId || `${ADDON_REF}-collection-menu`);

      usedMenuManager = true;
      return;
    } catch (err) {
      usedMenuManager = false;
      unregisterMenus();
      Zotero.debug(`Zotero-Rho-research MenuManager fallback: ${err}`);
    }
  }

  Zotero.getMainWindows?.().forEach((win: any) => addFallbackMenuToWindow(win));
}

export function addFallbackMenuToWindow(win: any): void {
  if (usedMenuManager) return;
  try {
    const popup = win?.document?.getElementById("menu_ToolsPopup");
    if (!popup || popup.querySelector(FALLBACK_MARKER)) return;
    const fragment = win.MozXULElement.parseXULToFragment(`
      <menuseparator data-zotero-rho-research-fallback="true" />
      <menuitem data-zotero-rho-research-fallback="true" label="${getString("menu-workbench", undefined, "打开 Zotero-Rho-research 工作台")}" />
      <menuitem data-zotero-rho-research-fallback="true" label="${getString("menu-toggle-sidepanel", undefined, "切换 Rho 随行研究侧栏 (Alt+Shift+S)")}" />
      <menuitem data-zotero-rho-research-fallback="true" label="${getString("menu-add-project", undefined, "添加所选文献到当前项目")}" />
      <menuitem data-zotero-rho-research-fallback="true" label="${getString("menu-open-settings", undefined, "Zotero-Rho-research 设置…")}" />
    `);
    const [, openItem, sideItem, addItem, settingsItem] = Array.from(fragment.children) as any[];
    openItem.addEventListener("command", () => openWorkbench());
    sideItem.addEventListener("command", () => toggleSidePanel(win));
    addItem.addEventListener("command", () => void addSelectionToActiveProject(getSelectedRawItems()));
    settingsItem.addEventListener("command", () => openSettingsPane());
    popup.appendChild(fragment);
  } catch (err) {
    Zotero.debug(`Zotero-Rho-research fallback menu failed: ${err}`);
  }
}

export function removeFallbackMenuFromWindow(win: any): void {
  win?.document?.querySelectorAll?.(FALLBACK_MARKER)?.forEach((el: Element) => el.remove());
}

export function unregisterMenus(): void {
  while (REGISTERED_MENU_IDS.length) {
    const id = REGISTERED_MENU_IDS.pop()!;
    try {
      Zotero.MenuManager?.unregisterMenu?.(id);
    } catch {
      // ignore
    }
  }
  usedMenuManager = false;
  Zotero.getMainWindows?.().forEach((win: any) => removeFallbackMenuFromWindow(win));
}
