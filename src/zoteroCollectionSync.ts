import { getSettings, PREF_KEYS, setPref } from "./constants";
import { flattenBranchTree } from "./core/index";
import type { ResearchProject } from "./runtime/store";
import { loadWorkspace, saveWorkspaceSilent } from "./runtime/store";

declare const Zotero: any;

export interface ProjectTreeSyncResult {
  skipped?: boolean;
  rootName: string;
  rootKey: string | null;
  projectKey: string | null;
  branchCount: number;
  createdCount: number;
  renamedCount: number;
  syncedItems: number;
}

export interface AllTreesSyncResult {
  skipped?: boolean;
  rootName: string;
  rootKey: string | null;
  projectCount: number;
  branchCount: number;
  createdCount: number;
  renamedCount: number;
  syncedItems: number;
}

let internalSyncDepth = 0;
let syncQueue: Promise<void> = Promise.resolve();

/** True while Rho is mutating its managed Zotero collection tree so Zotero.Notifier ignores self-triggered events. */
export function isInternalCollectionSync(): boolean {
  return internalSyncDepth > 0;
}

function enqueueSync<T>(task: () => Promise<T>): Promise<T> {
  const run = syncQueue.then(task, task);
  syncQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function toArray(raw: any): any[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "object") {
    if (typeof raw[Symbol.iterator] === "function") return Array.from(raw);
    return Object.values(raw);
  }
  return [];
}

function getAllLibraryCollections(libID: number): any[] {
  if (!Zotero?.Collections?.getByLibrary) return [];
  try {
    return toArray(Zotero.Collections.getByLibrary(libID, true)).filter((c) => c && !c.deleted);
  } catch {
    try {
      return toArray(Zotero.Collections.getByLibrary(libID)).filter((c) => c && !c.deleted);
    } catch {
      return [];
    }
  }
}

function sanitizeCollectionName(raw: string, fallback: string): string {
  const clean = String(raw || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (clean || fallback).slice(0, 120);
}

function sameParent(colParentID: any, targetParentID: number | null): boolean {
  const normCol = colParentID ? Number(colParentID) : null;
  const normTarget = targetParentID ? Number(targetParentID) : null;
  return normCol === normTarget;
}

async function ensureCollection(
  libID: number,
  parentID: number | null,
  savedKey: string | null | undefined,
  rawName: string,
  fallbackName: string,
  allColsCache?: any[],
): Promise<{ col: any; created: boolean; renamed: boolean }> {
  const targetName = sanitizeCollectionName(rawName, fallbackName);
  let col: any = null;

  // 1. Prefer previously bound collection key so renames preserve the exact Zotero folder & user-placed items!
  if (savedKey && Zotero?.Collections?.getByLibraryAndKey) {
    try {
      const found = Zotero.Collections.getByLibraryAndKey(libID, savedKey);
      if (found && !found.deleted) {
        col = found;
      }
    } catch {
      // fall through
    }
  }

  // 2. Otherwise search sibling collections under parentID by name (case-insensitive)
  if (!col) {
    const siblings = allColsCache
      ? allColsCache.filter((c) => c && !c.deleted && sameParent(c.parentID, parentID))
      : parentID && Zotero?.Collections?.get?.(parentID)?.getChildCollections
        ? toArray(Zotero.Collections.get(parentID).getChildCollections()).filter((c) => c && !c.deleted)
        : getAllLibraryCollections(libID).filter((c) => sameParent(c.parentID, parentID));
    const lower = targetName.toLowerCase();
    col = siblings.find((c) => String(c.name || "").trim().toLowerCase() === lower) || null;
  }

  // 3. Create new Zotero.Collection if missing
  if (!col) {
    col = new Zotero.Collection();
    col.libraryID = libID;
    col.name = targetName;
    if (parentID) col.parentID = parentID;
    await col.saveTx();
    if (allColsCache) allColsCache.push(col);
    return { col, created: true, renamed: false };
  }

  // 4. Rename or re-parent if title/hierarchy changed
  let renamed = false;
  let dirty = false;
  if (String(col.name || "") !== targetName) {
    col.name = targetName;
    renamed = true;
    dirty = true;
  }
  if (!sameParent(col.parentID, parentID)) {
    col.parentID = parentID || false;
    dirty = true;
  }
  if (dirty) {
    await col.saveTx();
  }
  return { col, created: false, renamed };
}

async function addRegularItemsToCollection(libID: number, col: any, itemKeys: string[]): Promise<number> {
  if (!col || !itemKeys.length) return 0;
  const existingIds = new Set<number>();
  try {
    for (const id of toArray(col.getChildItems?.(true))) {
      const n = Number(id);
      if (Number.isFinite(n) && n > 0) existingIds.add(n);
    }
  } catch {
    // ignore
  }

  const missingItems: any[] = [];
  const missingIds: number[] = [];
  const seenKey = new Set<string>();
  for (const key of itemKeys) {
    if (!key || seenKey.has(key)) continue;
    seenKey.add(key);
    try {
      const it = Zotero?.Items?.getByLibraryAndKey?.(libID, key);
      if (!it || it.deleted || !it.isRegularItem?.()) continue;
      const id = Number(it.id);
      if (!Number.isFinite(id) || existingIds.has(id)) continue;
      existingIds.add(id);
      missingItems.push(it);
      missingIds.push(id);
    } catch {
      // ignore invalid key
    }
  }
  if (!missingIds.length) return 0;

  if (typeof col.addItems === "function" && typeof Zotero?.DB?.executeTransaction === "function") {
    await Zotero.DB.executeTransaction(async () => {
      await col.addItems(missingIds);
    });
    return missingIds.length;
  }

  let added = 0;
  for (const it of missingItems) {
    try {
      if (typeof it.addToCollection === "function") {
        it.addToCollection(col.id);
        await it.saveTx?.();
        added++;
      } else if (typeof col.addItem === "function") {
        await col.addItem(it.id);
        added++;
      }
    } catch {
      // skip item
    }
  }
  return added;
}

export function getRootCollectionInfo(): { name: string; key: string | null; id: number | null } {
  const cfg = getSettings();
  const rootName = cfg.rootCollectionName || "Rho-research";
  const libID = Zotero?.Libraries?.userLibraryID;
  if (!libID || !Zotero?.Collections) {
    return { name: rootName, key: cfg.rootCollectionKey || null, id: null };
  }
  if (cfg.rootCollectionKey) {
    try {
      const c = Zotero.Collections.getByLibraryAndKey?.(libID, cfg.rootCollectionKey);
      if (c && !c.deleted) return { name: String(c.name || rootName), key: String(c.key), id: Number(c.id) };
    } catch {
      // ignore
    }
  }
  const top = getAllLibraryCollections(libID).find(
    (c) => !c.parentID && String(c.name || "").trim().toLowerCase() === rootName.toLowerCase(),
  );
  if (top) return { name: String(top.name), key: String(top.key), id: Number(top.id) };
  return { name: rootName, key: null, id: null };
}

export async function ensureRootCollection(
  allColsCache?: any[],
): Promise<{ col: any; key: string; id: number; name: string; created: boolean; renamed: boolean } | null> {
  const libID = Zotero?.Libraries?.userLibraryID;
  if (!libID || typeof Zotero?.Collection !== "function") return null;
  const cfg = getSettings();
  const rootName = cfg.rootCollectionName || "Rho-research";
  const res = await ensureCollection(libID, null, cfg.rootCollectionKey, rootName, "Rho-research", allColsCache);
  const key = String(res.col.key);
  if (cfg.rootCollectionKey !== key) {
    try {
      setPref(PREF_KEYS.rootCollectionKey, key);
    } catch {
      // ignore
    }
  }
  return {
    col: res.col,
    key,
    id: Number(res.col.id),
    name: String(res.col.name || rootName),
    created: res.created,
    renamed: res.renamed,
  };
}

async function syncSingleProjectInternal(
  proj: ResearchProject,
  rootInfo: { col: any; key: string; id: number; name: string },
  allColsCache: any[],
): Promise<{
  dirtyStore: boolean;
  projectKey: string;
  branchCount: number;
  createdCount: number;
  renamedCount: number;
  syncedItems: number;
}> {
  const libID = Zotero.Libraries.userLibraryID;
  let dirtyStore = false;
  let createdCount = 0;
  let renamedCount = 0;
  let syncedItems = 0;

  // 1. Project collection directly under Rho-research
  const projRes = await ensureCollection(libID, rootInfo.id, proj.zoteroCollectionKey, proj.name, "Research Project", allColsCache);
  if (projRes.created) createdCount++;
  if (projRes.renamed) renamedCount++;
  const projColKey = String(projRes.col.key);
  if (proj.zoteroCollectionKey !== projColKey) {
    proj.zoteroCollectionKey = projColKey;
    dirtyStore = true;
  }

  // Sync direct project items into the project's collection
  const projItemKeys = new Set<string>(proj.itemKeys || []);

  // 2. Recursively sync every non-trashed main branch & child branch as subcollections
  const flat = flattenBranchTree(proj.branches || [], { includeTrashed: false });
  const branchColById = new Map<string, any>();

  for (const { branch } of flat) {
    const parentCol = branch.parentId ? branchColById.get(branch.parentId) || projRes.col : projRes.col;
    const brRes = await ensureCollection(
      libID,
      Number(parentCol.id),
      branch.zoteroCollectionKey,
      branch.title,
      branch.parentId ? "Sub-branch" : "Main Branch",
      allColsCache,
    );
    if (brRes.created) createdCount++;
    if (brRes.renamed) renamedCount++;
    const brKey = String(brRes.col.key);
    if (branch.zoteroCollectionKey !== brKey) {
      branch.zoteroCollectionKey = brKey;
      dirtyStore = true;
    }
    branchColById.set(branch.id, brRes.col);

    // Collect items explicitly attached to this branch (branch.itemKeys + branch messages)
    const brItemKeys = new Set<string>(branch.itemKeys || []);
    for (const msg of branch.messages || []) {
      for (const k of msg.itemKeys || []) {
        if (k) brItemKeys.add(k);
      }
    }
    if (brItemKeys.size > 0) {
      syncedItems += await addRegularItemsToCollection(libID, brRes.col, [...brItemKeys]);
      for (const k of brItemKeys) projItemKeys.add(k);
    }
  }

  if (projItemKeys.size > 0) {
    syncedItems += await addRegularItemsToCollection(libID, projRes.col, [...projItemKeys]);
  }

  return {
    dirtyStore,
    projectKey: projColKey,
    branchCount: flat.length,
    createdCount,
    renamedCount,
    syncedItems,
  };
}

export async function syncProjectCollectionTree(
  projectId: string,
  opts: { force?: boolean } = {},
): Promise<ProjectTreeSyncResult> {
  const cfg = getSettings();
  const rootName = cfg.rootCollectionName || "Rho-research";
  if (!opts.force && !cfg.autoSyncCollectionTree) {
    return { skipped: true, rootName, rootKey: cfg.rootCollectionKey || null, projectKey: null, branchCount: 0, createdCount: 0, renamedCount: 0, syncedItems: 0 };
  }
  if (!Zotero?.Libraries?.userLibraryID || typeof Zotero?.Collection !== "function") {
    return { skipped: true, rootName, rootKey: null, projectKey: null, branchCount: 0, createdCount: 0, renamedCount: 0, syncedItems: 0 };
  }

  return enqueueSync(async () => {
    internalSyncDepth++;
    try {
      const ws = await loadWorkspace();
      const proj = ws.projects.find((p) => p.id === projectId);
      if (!proj) {
        return { skipped: true, rootName, rootKey: cfg.rootCollectionKey || null, projectKey: null, branchCount: 0, createdCount: 0, renamedCount: 0, syncedItems: 0 };
      }
      const libID = Zotero.Libraries.userLibraryID;
      const allCols = getAllLibraryCollections(libID);
      const rootInfo = await ensureRootCollection(allCols);
      if (!rootInfo) {
        return { skipped: true, rootName, rootKey: null, projectKey: null, branchCount: 0, createdCount: 0, renamedCount: 0, syncedItems: 0 };
      }
      const r = await syncSingleProjectInternal(proj, rootInfo, allCols);
      if (r.dirtyStore) {
        await saveWorkspaceSilent();
      }
      return {
        rootName: rootInfo.name,
        rootKey: rootInfo.key,
        projectKey: r.projectKey,
        branchCount: r.branchCount,
        createdCount: r.createdCount + (rootInfo.created ? 1 : 0),
        renamedCount: r.renamedCount + (rootInfo.renamed ? 1 : 0),
        syncedItems: r.syncedItems,
      };
    } catch (err) {
      Zotero?.debug?.(`Zotero-Rho-research collection tree sync error: ${err}`);
      return { skipped: true, rootName, rootKey: null, projectKey: null, branchCount: 0, createdCount: 0, renamedCount: 0, syncedItems: 0 };
    } finally {
      internalSyncDepth = Math.max(0, internalSyncDepth - 1);
    }
  });
}

export async function syncAllProjectsToZoteroTree(force = false): Promise<AllTreesSyncResult> {
  const cfg = getSettings();
  const rootName = cfg.rootCollectionName || "Rho-research";
  if (!force && !cfg.autoSyncCollectionTree) {
    return { skipped: true, rootName, rootKey: cfg.rootCollectionKey || null, projectCount: 0, branchCount: 0, createdCount: 0, renamedCount: 0, syncedItems: 0 };
  }
  if (!Zotero?.Libraries?.userLibraryID || typeof Zotero?.Collection !== "function") {
    return { skipped: true, rootName, rootKey: null, projectCount: 0, branchCount: 0, createdCount: 0, renamedCount: 0, syncedItems: 0 };
  }

  return enqueueSync(async () => {
    internalSyncDepth++;
    try {
      const ws = await loadWorkspace();
      const libID = Zotero.Libraries.userLibraryID;
      const allCols = getAllLibraryCollections(libID);
      const rootInfo = await ensureRootCollection(allCols);
      if (!rootInfo) {
        return { skipped: true, rootName, rootKey: null, projectCount: 0, branchCount: 0, createdCount: 0, renamedCount: 0, syncedItems: 0 };
      }
      let dirty = false;
      let branchCount = 0;
      let createdCount = rootInfo.created ? 1 : 0;
      let renamedCount = rootInfo.renamed ? 1 : 0;
      let syncedItems = 0;

      for (const proj of ws.projects) {
        const r = await syncSingleProjectInternal(proj, rootInfo, allCols);
        if (r.dirtyStore) dirty = true;
        branchCount += r.branchCount;
        createdCount += r.createdCount;
        renamedCount += r.renamedCount;
        syncedItems += r.syncedItems;
      }
      if (dirty) {
        await saveWorkspaceSilent();
      }
      return {
        rootName: rootInfo.name,
        rootKey: rootInfo.key,
        projectCount: ws.projects.length,
        branchCount,
        createdCount,
        renamedCount,
        syncedItems,
      };
    } catch (err) {
      Zotero?.debug?.(`Zotero-Rho-research full tree sync error: ${err}`);
      return { skipped: true, rootName, rootKey: null, projectCount: 0, branchCount: 0, createdCount: 0, renamedCount: 0, syncedItems: 0 };
    } finally {
      internalSyncDepth = Math.max(0, internalSyncDepth - 1);
    }
  });
}

export function selectZoteroCollectionByKey(collectionKey: string): boolean {
  try {
    const libID = Zotero?.Libraries?.userLibraryID;
    if (!libID || !collectionKey) return false;
    const col = Zotero?.Collections?.getByLibraryAndKey?.(libID, collectionKey);
    if (!col || col.deleted) return false;
    const win = Zotero?.getMainWindow?.();
    try {
      win?.Zotero_Tabs?.select?.("zotero-pane");
    } catch {
      // ignore
    }
    const pane = Zotero?.getActiveZoteroPane?.();
    if (!pane) return false;
    if (typeof pane.collectionsView?.selectCollection === "function") {
      pane.collectionsView.selectCollection(col.id);
      return true;
    }
    if (typeof pane.selectCollection === "function") {
      pane.selectCollection(col.id);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
