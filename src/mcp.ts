import { ADDON_VERSION, getSettings, MCP_URL } from "./constants";
import {
  extractBearerToken,
  isLoopbackOrigin,
  JsonRpcRequest,
  MCP_TOOL_DEFINITIONS,
  mcpError,
  mcpSuccess,
  mcpToolResult,
  safeEqualToken,
} from "./core/index";
import { formatItemsWithCSL, listCitationStyles } from "./csl";

declare const Zotero: any;

let ownsMcpRoute = false;

export type McpProvider = "Zotero-Rho-research" | "external" | "disabled";

export function getMcpStatus(): { enabled: boolean; provider: McpProvider; url: string } {
  const settings = getSettings();
  if (!settings.mcpEnabled) return { enabled: false, provider: "disabled", url: MCP_URL };
  if (ownsMcpRoute) return { enabled: true, provider: "Zotero-Rho-research", url: MCP_URL };
  if (Zotero.Server?.Endpoints?.["/mcp"]) return { enabled: true, provider: "external", url: MCP_URL };
  return { enabled: false, provider: "disabled", url: MCP_URL };
}

function normalizeHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [k, v] of Object.entries(headers)) out[k.toLowerCase()] = String(v ?? "");
  return out;
}

function safeField(item: any, field: string): string {
  try {
    return String(item.getField(field) || "");
  } catch {
    return "";
  }
}

async function handleSearchLibrary(args: Record<string, any>) {
  const q = String(args.q || "").trim();
  const limit = Math.max(1, Math.min(Number(args.limit) || 20, 200));
  const offset = Math.max(0, Number(args.offset) || 0);
  const libID = Number(args.libraryID) || Zotero.Libraries.userLibraryID;
  const search = new Zotero.Search();
  search.libraryID = libID;
  search.addCondition("itemType", "isNot", "attachment");
  search.addCondition("itemType", "isNot", "note");
  search.addCondition("itemType", "isNot", "annotation");
  if (q) search.addCondition("quicksearch-everything", "contains", q);
  const allIDs: number[] = await search.search();
  const rawItems: any[] = allIDs.slice(offset, offset + limit).length
    ? Zotero.Items.get(allIDs.slice(offset, offset + limit)) || []
    : [];
  const results = rawItems
    .filter((item) => item && !item.deleted && item.isRegularItem?.())
    .map((item) => ({
      key: String(item.key || ""),
      title: safeField(item, "title"),
      creators: (item.getCreators?.() || [])
        .map((c: any) => (c.name ? String(c.name) : [c.firstName, c.lastName].filter(Boolean).join(" ")))
        .filter(Boolean)
        .join(", "),
      date: safeField(item, "date"),
      publicationTitle: safeField(item, "publicationTitle") || safeField(item, "bookTitle"),
      DOI: safeField(item, "DOI"),
      itemType: String(item.itemType || ""),
    }))
    .filter((row) => /^[A-Z0-9]{8}$/.test(row.key) && row.title);
  return { results, pagination: { limit, offset, total: allIDs.length, hasMore: offset + limit < allIDs.length } };
}

async function dispatchMcpRequest(req: any) {
  const settings = getSettings();
  const h = normalizeHeaders(req?.headers);
  const origin = h["origin"];
  if (origin && !isLoopbackOrigin(origin)) {
    return [403, { "Content-Type": "application/json; charset=utf-8" }, JSON.stringify(mcpError(null, -32000, "Origin not permitted."))];
  }
  const corsOrigin = origin && isLoopbackOrigin(origin) ? origin : undefined;
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...(corsOrigin ? { "Access-Control-Allow-Origin": corsOrigin, Vary: "Origin" } : {}),
  };
  if (req?.method === "OPTIONS") {
    return [204, { ...headers, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Rho-Token" }, ""];
  }
  const token = extractBearerToken(h["authorization"], h["x-rho-token"]);
  if (!safeEqualToken(settings.bridgeToken, token)) {
    return [401, headers, JSON.stringify(mcpError(null, -32001, "Invalid token."))];
  }
  const packet = (req?.data || {}) as JsonRpcRequest;
  const id = packet.id ?? null;
  const method = String(packet.method || "");
  const params = packet.params || {};
  try {
    if (method === "initialize") {
      return [200, headers, JSON.stringify(mcpSuccess(id, { protocolVersion: "2024-11-05", serverInfo: { name: "Zotero-Rho-research", version: ADDON_VERSION }, capabilities: { tools: {} } }))];
    }
    if (method === "notifications/initialized" || method === "ping") {
      return [200, headers, JSON.stringify(mcpSuccess(id, {}))];
    }
    if (method === "tools/list") {
      return [200, headers, JSON.stringify(mcpSuccess(id, { tools: MCP_TOOL_DEFINITIONS }))];
    }
    if (method === "tools/call") {
      const name = String(params.name || "");
      const args = params.arguments || {};
      if (name === "search_library") return [200, headers, JSON.stringify(mcpSuccess(id, mcpToolResult(await handleSearchLibrary(args))))];
      if (name === "list_citation_styles") return [200, headers, JSON.stringify(mcpSuccess(id, mcpToolResult({ styles: listCitationStyles(String(args.filter || "")) })))];
      if (name === "get_citation") {
        const keys: string[] = Array.isArray(args.itemKeys) ? args.itemKeys : [];
        const libID = Number(args.libraryID) || Zotero.Libraries.userLibraryID;
        const items = keys.map((k) => Zotero.Items.getByLibraryAndKey(libID, k)).filter((i) => i && !i.deleted);
        const text = formatItemsWithCSL(items, String(args.style || ""), args.mode === "bibliography" ? "bibliography" : "citation", args.contentType === "html" ? "html" : "text");
        return [200, headers, JSON.stringify(mcpSuccess(id, mcpToolResult({ text, content: text, itemKeys: keys, style: args.style, mode: args.mode })))];
      }
      return [200, headers, JSON.stringify(mcpSuccess(id, mcpToolResult(`Unknown tool: ${name}`, true)))];
    }
    return [200, headers, JSON.stringify(mcpError(id, -32601, `Method not found: ${method}`))];
  } catch (err) {
    return [200, headers, JSON.stringify(mcpSuccess(id, mcpToolResult(String((err as Error)?.message || err), true)))];
  }
}

export function registerMcpEndpoint(): void {
  if (!Zotero.Server?.Endpoints) return;
  if (!getSettings().mcpEnabled) {
    unregisterMcpEndpoint();
    return;
  }
  if (!Zotero.Server.Endpoints["/mcp"]) {
    const Ctor: any = function () {};
    Ctor.prototype = {
      supportedMethods: ["POST", "OPTIONS"],
      supportedDataTypes: ["application/json"],
      permitBookmarklet: false,
      init: dispatchMcpRequest,
    };
    Zotero.Server.Endpoints["/mcp"] = Ctor;
    ownsMcpRoute = true;
  }
}

export function unregisterMcpEndpoint(): void {
  if (ownsMcpRoute && Zotero.Server?.Endpoints) {
    delete Zotero.Server.Endpoints["/mcp"];
    ownsMcpRoute = false;
  }
}
