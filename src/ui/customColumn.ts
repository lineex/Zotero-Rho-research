import { ADDON_ID, getEffectiveUiLang, getSettings } from "../constants";
import { loadWorkspace, subscribeWorkspace, WorkspaceData } from "../runtime/store";

declare const Zotero: any;

let registeredDataKey: string | false = false;
let unsubStore: (() => void) | null = null;

// Fast synchronous lookup cache for Zotero's virtualized ItemTree row renderer
const itemBadgeCache = new Map<string, string>();
let collectionProjectMap = new Map<string, string[]>();

function rebuildColumnCache(ws: WorkspaceData | null): void {
  itemBadgeCache.clear();
  collectionProjectMap = new Map();
  if (!ws?.projects?.length) return;

  for (const proj of ws.projects) {
    const shortName = proj.name.length > 12 ? `${proj.name.slice(0, 12)}…` : proj.name;
    for (const ck of proj.collectionKeys || []) {
      const list = collectionProjectMap.get(ck) || [];
      if (!list.includes(shortName)) list.push(shortName);
      collectionProjectMap.set(ck, list);
    }
    if (proj.zoteroCollectionKey) {
      const list = collectionProjectMap.get(proj.zoteroCollectionKey) || [];
      if (!list.includes(shortName)) list.push(shortName);
      collectionProjectMap.set(proj.zoteroCollectionKey, list);
    }
    for (const br of proj.branches || []) {
      if (br.status !== "trashed" && br.zoteroCollectionKey) {
        const brShort = br.title.length > 10 ? `${br.title.slice(0, 10)}…` : br.title;
        const label = `${shortName}/${brShort}`;
        const list = collectionProjectMap.get(br.zoteroCollectionKey) || [];
        if (!list.includes(label)) list.push(label);
        collectionProjectMap.set(br.zoteroCollectionKey, list);
      }
    }
    for (const ik of proj.itemKeys || []) {
      const hasMatrix =
        proj.matrixCells?.[ik] &&
        Object.values(proj.matrixCells[ik]).some((v) => String(v || "").trim().length > 0);
      const tag = hasMatrix ? `● ${shortName} ✓` : `● ${shortName}`;
      const prev = itemBadgeCache.get(ik);
      itemBadgeCache.set(ik, prev ? `${prev} | ${tag}` : tag);
    }
  }
  try {
    Zotero?.ItemTreeManager?.refreshColumns?.();
  } catch {
    // ignore
  }
}

export function registerProjectColumn(): void {
  unregisterProjectColumn();
  if (!getSettings().showCustomColumn) return;
  if (typeof Zotero?.ItemTreeManager?.registerColumn !== "function") return;

  void loadWorkspace().then((ws) => rebuildColumnCache(ws)).catch(() => {});
  unsubStore = subscribeWorkspace((ws) => rebuildColumnCache(ws));

  try {
    registeredDataKey = Zotero.ItemTreeManager.registerColumn({
      dataKey: "rhoProjectStatus",
      label: getEffectiveUiLang() === "en" ? "Rho Project" : "Rho 研究项目",
      pluginID: ADDON_ID,
      enabledTreeIDs: ["main"],
      flex: 0,
      width: "135px",
      minWidth: 84,
      showInColumnPicker: true,
      zoteroPersist: ["width", "hidden", "sortDirection"],
      dataProvider: (item: any) => {
        try {
          if (!item || !item.isRegularItem?.()) return "";
          const direct = itemBadgeCache.get(String(item.key));
          if (direct) return direct;
          if (collectionProjectMap.size > 0) {
            const colIDs: number[] = item.getCollections?.() || [];
            for (const cid of colIDs) {
              const col = Zotero.Collections?.get?.(cid);
              if (col?.key && collectionProjectMap.has(String(col.key))) {
                return `○ ${collectionProjectMap.get(String(col.key))!.join(" / ")}`;
              }
            }
          }
          return "";
        } catch {
          return "";
        }
      },
    });
  } catch (err) {
    Zotero.debug(`Zotero-Rho-research custom column registration failed: ${err}`);
  }
}

export function unregisterProjectColumn(): void {
  if (unsubStore) {
    try {
      unsubStore();
    } catch {}
    unsubStore = null;
  }
  if (registeredDataKey && typeof Zotero?.ItemTreeManager?.unregisterColumn === "function") {
    try {
      Zotero.ItemTreeManager.unregisterColumn(registeredDataKey);
    } catch {
      // ignore
    }
  }
  registeredDataKey = false;
}
