import { stripHtmlToText } from "./core/index";

declare const Zotero: any;

export interface StyleOption {
  id: string;
  title: string;
}

function asArray<T = any>(val: any): T[] {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  if (typeof val !== "string" && typeof val[Symbol.iterator] === "function") {
    try {
      return Array.from(val) as T[];
    } catch {
      return [];
    }
  }
  if (typeof val === "object") {
    try {
      return Object.values(val) as T[];
    } catch {
      return [];
    }
  }
  return [];
}

export function listCitationStyles(filter = ""): StyleOption[] {
  const q = String(filter || "").trim().toLowerCase();
  // Zotero 7–11's Zotero.Styles.getAll() returns a plain object map { [styleID]: Zotero.Style }, NOT an Array!
  const all = asArray<any>(Zotero.Styles?.getAll?.());
  return all
    .filter((s: any) => s && (s.styleID || s.id) && s.title)
    .filter((s: any) => {
      if (!q) return true;
      const id = String(s.styleID || s.id || "").toLowerCase();
      const title = String(s.title || "").toLowerCase();
      return id.includes(q) || title.includes(q);
    })
    .sort((a: any, b: any) => String(a.title || "").localeCompare(String(b.title || ""), "zh-CN"))
    .slice(0, 200)
    .map((s: any) => ({
      id: String(s.styleID || s.id),
      title: String(s.title),
    }));
}

export function resolveStyleID(rawStyle: string): string {
  const trimmed = String(rawStyle || "").trim();
  if (!trimmed) return "http://www.zotero.org/styles/apa";
  if (Zotero.Styles?.get?.(trimmed)) return trimmed;
  if (!/^https?:\/\//i.test(trimmed)) {
    const candidate = `http://www.zotero.org/styles/${trimmed}`;
    if (Zotero.Styles?.get?.(candidate)) return candidate;
  }
  const all = asArray<any>(Zotero.Styles?.getAll?.());
  const lower = trimmed.toLowerCase();
  const hit = all.find(
    (s) =>
      String(s.title || "").toLowerCase() === lower ||
      String(s.styleID || "").toLowerCase().endsWith(`/${lower}`),
  );
  return hit ? String(hit.styleID || hit.id) : trimmed;
}

function safeField(item: any, field: string): string {
  try {
    return String(item.getField(field) || "");
  } catch {
    return "";
  }
}

function formatCreatorsFlat(item: any): string {
  try {
    return (item.getCreators?.() || [])
      .map((c: any) => (c.name ? String(c.name) : [c.firstName, c.lastName].filter(Boolean).join(" ")))
      .filter(Boolean)
      .join(", ");
  } catch {
    return "";
  }
}

export function formatItemsWithCSL(
  items: any[],
  styleInput: string,
  mode: "citation" | "bibliography",
  contentType: "text" | "html" = "text",
): string {
  if (!items.length) return "";
  const styleID = resolveStyleID(styleInput);
  const style = Zotero.Styles?.get?.(styleID);

  if (style && typeof style.getCiteProc === "function") {
    let citeproc: any = null;
    try {
      const locale = String(Zotero.Prefs?.get?.("extensions.zotero.export.quickCopy.locale") || "en-US");
      citeproc = style.getCiteProc(locale, contentType);
      citeproc.updateItems(items.map((i) => i.id));
      let rendered = "";
      if (mode === "bibliography") {
        const bib = citeproc.makeBibliography();
        const entries: string[] = Array.isArray(bib?.[1]) ? bib[1] : [];
        rendered = entries.join("\n").trim();
      } else {
        const cluster = {
          citationItems: items.map((i) => ({ id: i.id })),
          properties: { noteIndex: 0 },
        };
        if (typeof citeproc.previewCitationCluster === "function") {
          rendered = String(citeproc.previewCitationCluster(cluster, [], [], contentType) || "");
        } else if (typeof citeproc.makeCitationCluster === "function") {
          rendered = String(citeproc.makeCitationCluster(cluster.citationItems) || "");
        }
      }
      if (rendered) {
        const clean = contentType === "text" ? stripHtmlToText(rendered) : rendered;
        if (clean.trim()) return clean.trim();
      }
    } catch (err) {
      Zotero.debug(`Rho CSL citeproc fallback: ${err}`);
    } finally {
      try {
        citeproc?.free?.();
      } catch {
        // ignore
      }
    }
  }

  if (Zotero.QuickCopy?.getContentFromItems) {
    try {
      const out = Zotero.QuickCopy.getContentFromItems(items, `bibliography=${styleID}`);
      const raw = contentType === "html" ? out?.html : out?.text;
      if (raw && String(raw).trim()) return String(raw).trim();
    } catch {
      // fall through
    }
  }

  if (mode === "citation") {
    return `(${items
      .map((i) => {
        const first = i.getCreators?.()?.[0];
        const author = first?.lastName || first?.name || "Unknown";
        const yr = String(safeField(i, "date")).match(/\b(1[5-9]\d{2}|20\d{2})\b/)?.[1] || "n.d.";
        return `${author}, ${yr}`;
      })
      .join("; ")})`;
  }
  return items
    .map((i) =>
      [formatCreatorsFlat(i), safeField(i, "date") ? `(${safeField(i, "date")})` : "", safeField(i, "title")]
        .filter(Boolean)
        .join(" "),
    )
    .join("\n");
}
