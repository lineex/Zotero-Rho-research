import { getSettings, PluginSettings } from "./constants";
import {
  buildCitationKey,
  extractYear,
  parseExtraIdentifiers,
  SerializedAnnotation,
  SerializedAttachment,
  SerializedCollectionRef,
  SerializedItem,
  SerializedNote,
  stripHtmlToText,
} from "./core/index";

declare const Zotero: any;

function safeField(item: any, field: string): string {
  try {
    const val = item.getField(field);
    return val === null || val === undefined ? "" : String(val);
  } catch {
    return "";
  }
}

export function getCollectionPath(collection: any, cache: Map<number, string>): string {
  if (!collection) return "";
  const id = collection.id;
  if (cache.has(id)) return cache.get(id)!;
  const parts: string[] = [];
  let current = collection;
  const seen = new Set<number>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    parts.unshift(String(current.name || current.key));
    if (!current.parentID) break;
    try {
      current = Zotero.Collections.get(current.parentID);
    } catch {
      break;
    }
  }
  const full = parts.join(" / ");
  cache.set(id, full);
  return full;
}

export function getCollectionsList(libraryID?: number) {
  const libID = libraryID ?? Zotero.Libraries.userLibraryID;
  const cache = new Map<number, string>();
  const cols = Zotero.Collections.getByLibrary(libID) || [];
  return cols.map((c: any) => {
    let itemCount = 0;
    try {
      itemCount = (c.getChildItems(true) || []).length;
    } catch {
      itemCount = 0;
    }
    return {
      id: c.id,
      key: c.key,
      name: c.name,
      parentID: c.parentID || null,
      libraryID: c.libraryID,
      path: getCollectionPath(c, cache),
      itemCount,
    };
  });
}

function getLibraryType(libraryID: number): string {
  try {
    const lib = Zotero.Libraries.get(libraryID);
    return String(lib?.libraryType || "user");
  } catch {
    return "user";
  }
}

async function resolveAttachmentPath(att: any): Promise<{ path: string | null; exists: boolean | null }> {
  try {
    const path = await att.getFilePathAsync?.();
    if (!path) {
      const syncPath = att.getFilePath?.();
      return { path: syncPath || null, exists: syncPath ? true : false };
    }
    return { path: String(path), exists: true };
  } catch {
    return { path: null, exists: null };
  }
}

export interface SerializeOptions {
  includeAnnotations?: boolean;
  includeNotes?: boolean;
  includeAttachmentPaths?: boolean;
  citeKeyFormat?: PluginSettings["citeKeyFormat"];
}

export async function serializeItem(
  item: any,
  opts?: SerializeOptions,
  collectionCache?: Map<number, string>,
): Promise<SerializedItem | null> {
  if (!item || item.isFeedItem?.()) return null;

  const settings = getSettings();
  const includeAnnotations = opts?.includeAnnotations ?? settings.includeAnnotations;
  const includeNotes = opts?.includeNotes ?? settings.includeNotes;
  const includeAttachmentPaths = opts?.includeAttachmentPaths ?? settings.includeAttachmentPaths;
  const citeKeyFormat = opts?.citeKeyFormat ?? settings.citeKeyFormat;
  const cache = collectionCache ?? new Map<number, string>();

  const date = safeField(item, "date");
  const extra = safeField(item, "extra");
  const extraIDs = parseExtraIdentifiers(extra);
  const creators = (item.getCreators?.() || []).map((c: any) => ({
    creatorType: String(c.creatorType || "author"),
    ...(c.firstName ? { firstName: String(c.firstName) } : {}),
    ...(c.lastName ? { lastName: String(c.lastName) } : {}),
    ...(c.name ? { name: String(c.name) } : {}),
    ...(typeof c.fieldMode === "number" ? { fieldMode: c.fieldMode } : {}),
  }));
  const title = safeField(item, "title");
  const year = extractYear(date);

  const collectionIDs: number[] = [...(item.getCollections?.() || [])];
  const collections: SerializedCollectionRef[] = collectionIDs
    .map((cid) => {
      try {
        const col = Zotero.Collections.get(cid);
        if (!col) return null;
        return {
          id: col.id,
          key: col.key,
          name: col.name,
          path: getCollectionPath(col, cache),
        };
      } catch {
        return null;
      }
    })
    .filter((x): x is SerializedCollectionRef => Boolean(x));

  const tags: string[] = (item.getTags?.() || []).map((t: any) => String(t.tag)).filter(Boolean);
  const isNote = Boolean(item.isNote?.());
  const isAttachment = Boolean(item.isAttachment?.());

  const serialized: SerializedItem = {
    id: item.id,
    key: String(item.key || ""),
    citationKey: buildCitationKey(
      { key: String(item.key || ""), creators, year, date, title, extra },
      citeKeyFormat,
    ),
    libraryID: item.libraryID,
    libraryType: getLibraryType(item.libraryID),
    itemType: String(item.itemType || ""),
    title,
    shortTitle: safeField(item, "shortTitle"),
    creators,
    date,
    year,
    publicationTitle:
      safeField(item, "publicationTitle") ||
      safeField(item, "bookTitle") ||
      safeField(item, "proceedingsTitle") ||
      safeField(item, "websiteTitle"),
    journalAbbreviation: safeField(item, "journalAbbreviation"),
    volume: safeField(item, "volume"),
    issue: safeField(item, "issue"),
    pages: safeField(item, "pages"),
    publisher: safeField(item, "publisher"),
    DOI: safeField(item, "DOI") || extraIDs.DOI,
    PMID: extraIDs.PMID,
    PMCID: extraIDs.PMCID,
    arXiv: extraIDs.arXiv,
    ISBN: safeField(item, "ISBN"),
    ISSN: safeField(item, "ISSN"),
    url: safeField(item, "url"),
    language: safeField(item, "language"),
    abstractNote: safeField(item, "abstractNote"),
    extra,
    tags,
    collections,
    dateAdded: item.dateAdded || undefined,
    dateModified: item.dateModified || undefined,
    isNote,
    isAttachment,
  };

  if (item.isRegularItem?.()) {
    const attachments: SerializedAttachment[] = [];
    const annotations: SerializedAnnotation[] = [];
    const attIDs: number[] = item.getAttachments?.() || [];
    const attItems: any[] = attIDs.length ? Zotero.Items.get(attIDs) || [] : [];

    for (const att of attItems) {
      if (!att || att.deleted) continue;
      let childAnnots: any[] = [];
      try {
        childAnnots = att.getAnnotations?.() || [];
      } catch {
        childAnnots = [];
      }
      const pathInfo = includeAttachmentPaths
        ? await resolveAttachmentPath(att)
        : { path: null, exists: null };
      attachments.push({
        id: att.id,
        key: String(att.key || ""),
        title: safeField(att, "title") || String(att.attachmentFilename || att.key || ""),
        contentType: String(att.attachmentContentType || ""),
        linkMode: Number(att.attachmentLinkMode ?? -1),
        ...(safeField(att, "url") ? { url: safeField(att, "url") } : {}),
        ...(includeAttachmentPaths ? { path: pathInfo.path, exists: pathInfo.exists } : {}),
        annotationCount: childAnnots.length,
      });

      if (includeAnnotations && childAnnots.length) {
        for (const ann of childAnnots) {
          if (!ann || ann.deleted) continue;
          annotations.push({
            id: ann.id,
            key: String(ann.key || ""),
            parentAttachmentID: att.id,
            parentAttachmentKey: String(att.key || ""),
            type: String(ann.annotationType || "highlight"),
            text: String(ann.annotationText || ""),
            comment: String(ann.annotationComment || ""),
            color: String(ann.annotationColor || ""),
            pageLabel: String(ann.annotationPageLabel || ""),
            sortIndex: String(ann.annotationSortIndex || ""),
            tags: (ann.getTags?.() || []).map((t: any) => String(t.tag)).filter(Boolean),
            dateModified: ann.dateModified || undefined,
          });
        }
      }
    }

    annotations.sort((a, b) => a.sortIndex.localeCompare(b.sortIndex));
    serialized.attachments = attachments;
    if (includeAnnotations) {
      serialized.annotations = annotations;
    }

    if (includeNotes) {
      const notes: SerializedNote[] = [];
      const noteIDs: number[] = item.getNotes?.() || [];
      const noteItems: any[] = noteIDs.length ? Zotero.Items.get(noteIDs) || [] : [];
      for (const note of noteItems) {
        if (!note || note.deleted) continue;
        const html = String(note.getNote?.() || "");
        const text = stripHtmlToText(html);
        const titleLine = text.split(/\r?\n/)[0]?.slice(0, 80) || "";
        notes.push({
          id: note.id,
          key: String(note.key || ""),
          title: titleLine,
          html,
          text,
          tags: (note.getTags?.() || []).map((t: any) => String(t.tag)).filter(Boolean),
          dateModified: note.dateModified || undefined,
        });
      }
      serialized.notes = notes;
    }
  } else if (isNote) {
    const html = String(item.getNote?.() || "");
    const text = stripHtmlToText(html);
    serialized.notes = [
      {
        id: item.id,
        key: String(item.key || ""),
        title: text.split(/\r?\n/)[0]?.slice(0, 80) || "",
        html,
        text,
        tags,
        dateModified: item.dateModified || undefined,
      },
    ];
  }

  return serialized;
}

export async function serializeItems(
  items: any[],
  opts?: SerializeOptions,
): Promise<SerializedItem[]> {
  const cache = new Map<number, string>();
  const out: SerializedItem[] = [];
  for (const item of items || []) {
    const s = await serializeItem(item, opts, cache);
    if (s) out.push(s);
  }
  return out;
}

/** Fast synchronous serializer for v1 API backward compatibility. */
export function serializeItemsSync(items: any[]) {
  const settings = getSettings();
  return (items || [])
    .filter((item: any) => item && !item.isFeedItem?.())
    .map((item: any) => {
      const date = safeField(item, "date");
      const extra = safeField(item, "extra");
      const extraIDs = parseExtraIdentifiers(extra);
      const creators = (item.getCreators?.() || []).map((creator: any) => ({ ...creator }));
      const title = safeField(item, "title");
      const year = extractYear(date);
      return {
        id: item.id,
        key: item.key,
        citationKey: buildCitationKey({ key: item.key, creators, year, date, title, extra }, settings.citeKeyFormat),
        libraryID: item.libraryID,
        itemType: item.itemType,
        title,
        creators,
        date,
        year,
        DOI: safeField(item, "DOI") || extraIDs.DOI,
        PMID: extraIDs.PMID,
        PMCID: extraIDs.PMCID,
        ISBN: safeField(item, "ISBN"),
        url: safeField(item, "url"),
        abstractNote: safeField(item, "abstractNote"),
        tags: (item.getTags?.() || []).map((tag: any) => tag.tag),
        collections: [...(item.getCollections?.() || [])],
        isNote: Boolean(item.isNote?.()),
        isAttachment: Boolean(item.isAttachment?.()),
      };
    });
}
