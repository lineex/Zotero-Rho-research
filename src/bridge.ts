import { ADDON_VERSION, BRIDGE_BASE_URL, getSettings } from "./constants";
import {
  extractBearerToken,
  formatResearchBundle,
  isLoopbackOrigin,
  safeEqualToken,
} from "./core/index";
import { ExportFormat, formatExport } from "./exporters";
import { getMcpStatus } from "./mcp";
import { getCollectionsList, serializeItem, serializeItems } from "./serializer";

declare const Zotero: any;

type HttpResponse = [number, string | Record<string, string>, string];

const REGISTERED_PATHS: string[] = [];

function jsonResponse(code: number, payload: unknown, corsOrigin?: string): HttpResponse {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  };
  if (corsOrigin) {
    headers["Access-Control-Allow-Origin"] = corsOrigin;
    headers["Vary"] = "Origin";
  }
  return [code, headers, JSON.stringify(payload)];
}

function textResponse(
  code: number,
  contentType: string,
  body: string,
  corsOrigin?: string,
): HttpResponse {
  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
  };
  if (corsOrigin) {
    headers["Access-Control-Allow-Origin"] = corsOrigin;
    headers["Vary"] = "Origin";
  }
  return [code, headers, body];
}

function normalizeHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [k, v] of Object.entries(headers)) {
    out[k.toLowerCase()] = String(v ?? "");
  }
  return out;
}

function checkAccess(
  request: { headers?: Record<string, string> },
  requireWrite = false,
): { ok: true; corsOrigin?: string } | { ok: false; response: HttpResponse } {
  const settings = getSettings();
  if (!settings.bridgeEnabled) {
    return {
      ok: false,
      response: jsonResponse(403, { error: "Local HTTP bridge is disabled in Zotero-Rho-research settings." }),
    };
  }
  const h = normalizeHeaders(request.headers);
  const origin = h["origin"];
  if (origin && !isLoopbackOrigin(origin)) {
    return {
      ok: false,
      response: jsonResponse(403, { error: "Origin not permitted. Only loopback origins are allowed." }),
    };
  }
  const corsOrigin = origin && isLoopbackOrigin(origin) ? origin : undefined;
  const token = extractBearerToken(h["authorization"], h["x-rho-token"]);
  if (!safeEqualToken(settings.bridgeToken, token)) {
    return {
      ok: false,
      response: jsonResponse(401, { error: "Invalid or missing bridge token." }, corsOrigin),
    };
  }
  if (requireWrite && !settings.bridgeAllowWrites) {
    return {
      ok: false,
      response: jsonResponse(403, { error: "Write operations are disabled in settings." }, corsOrigin),
    };
  }
  return { ok: true, corsOrigin };
}

function resolveItem(queryOrBody: { id?: unknown; key?: unknown; libraryID?: unknown }): any | null {
  const idNum = Number(queryOrBody.id);
  if (Number.isInteger(idNum) && idNum > 0) {
    const item = Zotero.Items.get(idNum);
    if (item && !item.deleted) return item;
  }
  const key = String(queryOrBody.key || "").trim();
  if (key) {
    const libID = Number(queryOrBody.libraryID) || Zotero.Libraries.userLibraryID;
    const item = Zotero.Items.getByLibraryAndKey(libID, key);
    if (item && !item.deleted) return item;
  }
  return null;
}

function parseBoolParam(val: string | undefined, fallback: boolean): boolean {
  if (val === undefined) return fallback;
  return val === "1" || val.toLowerCase() === "true";
}

function registerEndpoint(
  path: string,
  methods: string[],
  handler: (request: any) => Promise<HttpResponse>,
): void {
  const Ctor: any = function () {};
  Ctor.prototype = {
    supportedMethods: methods,
    supportedDataTypes: ["application/json"],
    permitBookmarklet: false,
    async init(request: any): Promise<HttpResponse> {
      try {
        if (request?.method === "OPTIONS") {
          const h = normalizeHeaders(request?.headers);
          const origin = h["origin"];
          if (origin && isLoopbackOrigin(origin)) {
            return [
              204,
              {
                "Access-Control-Allow-Origin": origin,
                "Access-Control-Allow-Methods": methods.join(", "),
                "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Rho-Token",
                Vary: "Origin",
              },
              "",
            ];
          }
          return [204, {}, ""];
        }
        return await handler(request || {});
      } catch (err) {
        Zotero.logError(err);
        return jsonResponse(500, { error: String(err) });
      }
    },
  };
  Zotero.Server.Endpoints[path] = Ctor;
  REGISTERED_PATHS.push(path);
}

export function registerBridgeEndpoints(): void {
  unregisterBridgeEndpoints();
  if (!Zotero.Server?.Endpoints || !getSettings().bridgeEnabled) return;

  registerEndpoint("/rho-research/health", ["GET", "OPTIONS"], async (req) => {
    const settings = getSettings();
    const h = normalizeHeaders(req.headers);
    const origin = h["origin"];
    if (origin && !isLoopbackOrigin(origin)) {
      return jsonResponse(403, { error: "Origin not permitted." });
    }
    const corsOrigin = origin && isLoopbackOrigin(origin) ? origin : undefined;
    return jsonResponse(
      200,
      {
        ok: true,
        plugin: "Zotero-Rho-research",
        pluginVersion: ADDON_VERSION,
        zoteroVersion: String(Zotero.version || ""),
        bridgeEnabled: settings.bridgeEnabled,
        writesAllowed: settings.bridgeAllowWrites,
        tokenRequired: Boolean(settings.bridgeToken),
        mcp: getMcpStatus(),
      },
      corsOrigin,
    );
  });

  registerEndpoint("/rho-research/selection", ["GET", "OPTIONS"], async (req) => {
    const access = checkAccess(req);
    if (!access.ok) return access.response;
    const q = req.query || {};
    const settings = getSettings();
    const raw = Zotero.getActiveZoteroPane?.()?.getSelectedItems?.() || [];
    const items = await serializeItems(raw, {
      includeAnnotations: parseBoolParam(q.includeAnnotations, settings.includeAnnotations),
      includeNotes: parseBoolParam(q.includeNotes, settings.includeNotes),
      includeAttachmentPaths: parseBoolParam(q.includeAttachments, settings.includeAttachmentPaths),
    });
    return jsonResponse(
      200,
      formatResearchBundle(items, {
        pluginVersion: ADDON_VERSION,
        zoteroVersion: String(Zotero.version || ""),
      }),
      access.corsOrigin,
    );
  });

  registerEndpoint("/rho-research/item", ["GET", "OPTIONS"], async (req) => {
    const access = checkAccess(req);
    if (!access.ok) return access.response;
    const q = req.query || {};
    const raw = resolveItem(q);
    if (!raw) return jsonResponse(404, { error: "Item not found." }, access.corsOrigin);
    const settings = getSettings();
    const item = await serializeItem(raw, {
      includeAnnotations: parseBoolParam(q.includeAnnotations, settings.includeAnnotations),
      includeNotes: parseBoolParam(q.includeNotes, settings.includeNotes),
      includeAttachmentPaths: parseBoolParam(q.includeAttachments, settings.includeAttachmentPaths),
    });
    return jsonResponse(200, { schemaVersion: 2, item }, access.corsOrigin);
  });

  registerEndpoint("/rho-research/search", ["GET", "OPTIONS"], async (req) => {
    const access = checkAccess(req);
    if (!access.ok) return access.response;
    const q = req.query || {};
    const queryText = String(q.q || "").trim();
    const limit = Math.max(1, Math.min(Number(q.limit) || 50, 500));
    const offset = Math.max(0, Number(q.offset) || 0);
    const libID = Number(q.libraryID) || Zotero.Libraries.userLibraryID;
    const search = new Zotero.Search();
    search.libraryID = libID;
    if (queryText) search.addCondition("quicksearch-titleCreatorYear", "contains", queryText);
    const allIDs: number[] = await search.search();
    const sliceIDs = allIDs.slice(offset, offset + limit);
    const items = await serializeItems(sliceIDs.length ? Zotero.Items.get(sliceIDs) || [] : [], {
      includeAnnotations: false,
      includeNotes: false,
      includeAttachmentPaths: true,
    });
    return jsonResponse(
      200,
      { schemaVersion: 2, query: queryText, pagination: { total: allIDs.length, offset, limit, hasMore: offset + limit < allIDs.length }, items },
      access.corsOrigin,
    );
  });

  registerEndpoint("/rho-research/collections", ["GET", "OPTIONS"], async (req) => {
    const access = checkAccess(req);
    if (!access.ok) return access.response;
    const libID = Number(req.query?.libraryID) || Zotero.Libraries.userLibraryID;
    return jsonResponse(200, { libraryID: libID, collections: getCollectionsList(libID) }, access.corsOrigin);
  });

  registerEndpoint("/rho-research/export", ["GET", "OPTIONS"], async (req) => {
    const access = checkAccess(req);
    if (!access.ok) return access.response;
    const q = req.query || {};
    const formatRaw = String(q.format || "json").toLowerCase();
    const format: ExportFormat =
      formatRaw === "md" || formatRaw === "markdown" ? "md" : formatRaw === "bibtex" || formatRaw === "bib" ? "bibtex" : formatRaw === "citekey" ? "citekey" : "json";
    const libID = Number(q.libraryID) || Zotero.Libraries.userLibraryID;
    const keysParam = String(q.keys || "").trim();
    const rawItems = keysParam
      ? keysParam.split(",").map((k) => k.trim()).filter(Boolean).map((k) => Zotero.Items.getByLibraryAndKey(libID, k)).filter((i) => i && !i.deleted)
      : Zotero.getActiveZoteroPane?.()?.getSelectedItems?.() || [];
    const { content } = await formatExport(rawItems, format);
    const mime = format === "json" ? "application/json; charset=utf-8" : format === "md" ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8";
    return textResponse(200, mime, content, access.corsOrigin);
  });

  registerEndpoint("/rho-research/notes", ["POST", "OPTIONS"], async (req) => {
    const access = checkAccess(req, true);
    if (!access.ok) return access.response;
    const body = req.data || {};
    const parent = resolveItem(body);
    if (!parent || !parent.isRegularItem?.()) return jsonResponse(400, { error: "Regular parent item required." }, access.corsOrigin);
    const html = String(body.html || "").trim();
    if (!html) return jsonResponse(400, { error: "Non-empty html required." }, access.corsOrigin);
    const note = new Zotero.Item("note");
    note.libraryID = parent.libraryID;
    note.parentID = parent.id;
    note.setNote(html);
    await note.saveTx();
    return jsonResponse(201, { id: note.id, key: note.key, parentID: note.parentID }, access.corsOrigin);
  });

  registerEndpoint("/rho-research/tags", ["POST", "OPTIONS"], async (req) => {
    const access = checkAccess(req, true);
    if (!access.ok) return access.response;
    const body = req.data || {};
    const item = resolveItem(body);
    if (!item) return jsonResponse(404, { error: "Item not found." }, access.corsOrigin);
    for (const t of Array.isArray(body.add) ? body.add : []) if (String(t).trim()) item.addTag(String(t).trim());
    for (const t of Array.isArray(body.remove) ? body.remove : []) if (String(t).trim()) item.removeTag(String(t).trim());
    await item.saveTx();
    return jsonResponse(200, { id: item.id, key: item.key, tags: (item.getTags?.() || []).map((t: any) => String(t.tag)) }, access.corsOrigin);
  });
}

export function unregisterBridgeEndpoints(): void {
  if (Zotero.Server?.Endpoints) {
    for (const path of REGISTERED_PATHS) delete Zotero.Server.Endpoints[path];
  }
  REGISTERED_PATHS.length = 0;
}

export function describeBridge() {
  const settings = getSettings();
  return {
    baseURL: BRIDGE_BASE_URL,
    enabled: settings.bridgeEnabled,
    writesAllowed: settings.bridgeAllowWrites,
    tokenRequired: Boolean(settings.bridgeToken),
    mcp: getMcpStatus(),
  };
}
