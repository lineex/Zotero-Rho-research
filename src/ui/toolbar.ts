import { ADDON_REF, getEffectiveUiLang, getSettings, ICON_MONO } from "../constants";
import { toggleSidePanel } from "./sidePanel";
import { openSettingsPane, openWorkbench } from "./workbench";

declare const Zotero: any;

const BTN_ID = `${ADDON_REF}-toolbar-btn`;

function findToolbarTarget(doc: Document): Element | null {
  return (
    doc.getElementById("zotero-items-toolbar") ||
    doc.getElementById("zotero-tb-search")?.parentElement ||
    doc.getElementById("zotero-toolbar-buttons-right") ||
    doc.querySelector("#zotero-toolbar .toolbar") ||
    null
  );
}

export function attachToolbarButton(win: any): void {
  if (!win?.document) return;
  removeToolbarButton(win);
  if (!getSettings().showToolbarButton) return;

  const doc = win.document as Document;
  const parent = findToolbarTarget(doc);
  if (!parent) return;

  try {
    const btn = (doc as any).createXULElement
      ? (doc as any).createXULElement("toolbarbutton")
      : doc.createElement("button");
    btn.setAttribute("id", BTN_ID);
    btn.setAttribute("class", "zotero-tb-button rho-toolbar-btn");
    btn.setAttribute("data-rho-state", "running");
    btn.setAttribute("image", ICON_MONO);
    btn.setAttribute("label", "Rho");
    const en = getEffectiveUiLang() === "en";
    btn.setAttribute("aria-label", en ? "Zotero-Rho-research Workbench" : "Zotero-Rho-research 工作台");
    btn.setAttribute(
      "tooltiptext",
      en
        ? "Zotero-Rho-research Workbench (Alt+Shift+R)\nClick: Open Workbench · Shift+Click / Middle-Click: Toggle Copilot Sidebar (Alt+Shift+S) · Right-Click: Settings"
        : "Zotero-Rho-research 工作台 (Alt+Shift+R)\n左键：打开工作台 · Shift+左键/中键：切换随行侧栏 (Alt+Shift+S) · 右键：打开设置",
    );
    btn.addEventListener("command", (ev: any) => {
      if (ev?.shiftKey) toggleSidePanel(win);
      else openWorkbench();
    });
    btn.addEventListener("click", (ev: MouseEvent) => {
      if (ev.button === 1) {
        ev.preventDefault();
        toggleSidePanel(win);
        return;
      }
      if (ev.button === 0 && !(doc as any).createXULElement) {
        if (ev.shiftKey) toggleSidePanel(win);
        else openWorkbench();
      }
      if (ev.button === 2) {
        ev.preventDefault();
        openSettingsPane();
      }
    });
    parent.appendChild(btn);
  } catch (err) {
    Zotero.debug(`Rho toolbar button injection failed: ${err}`);
  }
}

export function removeToolbarButton(win: any): void {
  win?.document?.getElementById?.(BTN_ID)?.remove?.();
}

export function refreshToolbarButtons(): void {
  Zotero.getMainWindows?.().forEach((win: any) => attachToolbarButton(win));
}
