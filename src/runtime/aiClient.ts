import { getSettings } from "../constants";
import { normalizeApiBaseURL } from "../core/index";

declare const Zotero: any;

export interface ChatTurn {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_call_id?: string;
  name?: string;
  tool_calls?: any[];
}

export interface AgentToolDef {
  name: string;
  description: string;
  parameters: Record<string, any>;
}

export interface AgentToolTrace {
  name: string;
  args: Record<string, any>;
  result: string;
  ok: boolean;
}

interface SafeAbort {
  signal?: AbortSignal;
  abort: () => void;
}

function createSafeAbort(): SafeAbort {
  try {
    const Ctor =
      (globalThis as any).AbortController ||
      (typeof Zotero !== "undefined" ? Zotero?.getMainWindow?.()?.AbortController : null);
    if (typeof Ctor === "function") {
      const ctrl = new Ctor();
      return { signal: ctrl.signal, abort: () => { try { ctrl.abort(); } catch {} } };
    }
  } catch {
    // ignore
  }
  return { abort: () => {} };
}

let activeAbort: SafeAbort | null = null;

export function abortActiveAiRequest(): void {
  try {
    activeAbort?.abort();
  } catch {
    // ignore
  }
  activeAbort = null;
}

export async function testAiConnection(
  rawBaseURL?: string,
  apiKey?: string,
  model?: string,
): Promise<{ ok: boolean; ms: number; message: string }> {
  const settings = getSettings();
  const start = Date.now();
  const ab = createSafeAbort();
  const timer = setTimeout(() => ab.abort(), 15000);
  try {
    const base = normalizeApiBaseURL(rawBaseURL ?? settings.aiBaseURL);
    const key = apiKey ?? settings.aiApiKey;
    const mdl = model ?? settings.aiModel;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (key) headers.Authorization = `Bearer ${key}`;
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers,
      ...(ab.signal ? { signal: ab.signal } : {}),
      body: JSON.stringify({
        model: mdl,
        messages: [{ role: "user", content: "Reply with OK only." }],
        max_tokens: 16,
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      return { ok: false, ms: Date.now() - start, message: `HTTP ${res.status}：${txt.slice(0, 180)}` };
    }
    return { ok: true, ms: Date.now() - start, message: `已连接 ${mdl}（${Date.now() - start} ms）` };
  } catch (err: any) {
    return {
      ok: false,
      ms: Date.now() - start,
      message: err?.name === "AbortError" ? "请求超时（15 秒）" : String(err?.message || err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function callAiChat(
  messages: ChatTurn[],
  onStreamDelta?: (delta: string, full: string) => void,
): Promise<string> {
  const res = await callAiWithTools(messages, [], async () => "", 1, onStreamDelta);
  return res.reply;
}

export async function callAiStream(
  messages: ChatTurn[],
  onDelta: (delta: string, full: string) => void,
): Promise<string> {
  return callAiChat(messages, onDelta);
}

async function consumeChatResponse(
  res: Response,
  step: number,
  onStreamDelta?: (delta: string, full: string) => void,
): Promise<{ content: string; calls: any[] }> {
  const ctype = String(res.headers?.get?.("content-type") || "").toLowerCase();
  const readerAvailable = Boolean(res.body && typeof (res.body as any).getReader === "function");

  if (!ctype.includes("text/event-stream") || !readerAvailable) {
    const json = (await res.json()) as any;
    const msg = json?.choices?.[0]?.message;
    if (!msg) throw new Error("AI 接口返回了空响应。");
    const content = typeof msg.content === "string" ? msg.content : "";
    const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (content && !calls.length) onStreamDelta?.(content, content);
    return { content, calls };
  }

  const reader = (res.body as any).getReader();
  const decoder = new TextDecoder("utf-8");
  let buf = "";
  let fullContent = "";
  const toolCallMap = new Map<
    number,
    { id: string; type: "function"; function: { name: string; arguments: string } }
  >();

  const processLine = (rawLine: string): boolean => {
    const line = rawLine.trim();
    if (!line || !line.startsWith("data:")) return false;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") return true;
    try {
      const parsed = JSON.parse(payload);
      const choice = parsed?.choices?.[0];
      const delta = choice?.delta || choice?.message;
      if (!delta) return false;
      if (typeof delta.content === "string" && delta.content) {
        fullContent += delta.content;
        onStreamDelta?.(delta.content, fullContent);
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = typeof tc?.index === "number" ? tc.index : 0;
          let entry = toolCallMap.get(idx);
          if (!entry) {
            entry = {
              id: String(tc?.id || `call_${step}_${idx}`),
              type: "function",
              function: { name: "", arguments: "" },
            };
            toolCallMap.set(idx, entry);
          }
          if (tc?.id) entry.id = String(tc.id);
          if (tc?.function?.name) entry.function.name += String(tc.function.name);
          if (tc?.function?.arguments) entry.function.arguments += String(tc.function.arguments);
        }
      }
    } catch {
      // ignore non-JSON keepalive comments
    }
    return false;
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const parts = buf.split("\n");
    buf = parts.pop() ?? "";
    for (const p of parts) {
      if (processLine(p)) {
        try { await reader.cancel(); } catch {}
        buf = "";
        break;
      }
    }
  }
  buf += decoder.decode();
  if (buf.trim()) {
    for (const p of buf.split("\n")) {
      if (processLine(p)) break;
    }
  }

  const calls = Array.from(toolCallMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => v);
  return { content: fullContent, calls };
}

export async function callAiWithTools(
  initialMessages: ChatTurn[],
  tools: AgentToolDef[],
  executeTool: (name: string, args: Record<string, any>) => Promise<string>,
  maxSteps = 5,
  onStreamDelta?: (delta: string, full: string) => void,
): Promise<{ reply: string; traces: AgentToolTrace[] }> {
  const settings = getSettings();
  if (!settings.aiEnabled) {
    throw new Error("AI 助手尚未启用。请在「设置 → Zotero-Rho-research」开启并配置 API，或切换至「本机 CLI 智能体 / 离线指令」模式。");
  }
  const base = normalizeApiBaseURL(settings.aiBaseURL);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (settings.aiApiKey) headers.Authorization = `Bearer ${settings.aiApiKey}`;

  const openAiTools = tools.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));

  const convo: ChatTurn[] = [...initialMessages];
  const traces: AgentToolTrace[] = [];
  const wantStream = typeof onStreamDelta === "function";

  abortActiveAiRequest();
  const ab = createSafeAbort();
  activeAbort = ab;
  const timer = setTimeout(() => ab.abort(), 120000);

  try {
    let useNativeTools = openAiTools.length > 0;
    for (let step = 0; step < Math.max(1, maxSteps); step++) {
      const payload: Record<string, any> = {
        model: settings.aiModel,
        messages: convo,
      };
      if (wantStream) payload.stream = true;
      if (useNativeTools) {
        payload.tools = openAiTools;
        payload.tool_choice = "auto";
      }

      let res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers,
        ...(ab.signal ? { signal: ab.signal } : {}),
        body: JSON.stringify(payload),
      });

      // Fallback gracefully if an OpenAI-compatible provider rejects `tools` or `stream`+`tools`
      if (!res.ok && (useNativeTools || payload.stream) && (res.status === 400 || res.status === 422)) {
        if (useNativeTools) {
          useNativeTools = false;
          delete payload.tools;
          delete payload.tool_choice;
        } else {
          delete payload.stream;
        }
        res = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers,
          ...(ab.signal ? { signal: ab.signal } : {}),
          body: JSON.stringify(payload),
        });
      }

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`AI 接口返回 HTTP ${res.status}：${body.slice(0, 260)}`);
      }

      const { content: rawContent, calls } = await consumeChatResponse(res, step, onStreamDelta);
      if (calls.length && step < maxSteps - 1) {
        convo.push({
          role: "assistant",
          content: rawContent,
          tool_calls: calls,
        });
        for (const tc of calls) {
          const fnName = String(tc?.function?.name || "");
          let args: Record<string, any> = {};
          try {
            args = JSON.parse(String(tc?.function?.arguments || "{}"));
          } catch {
            args = {};
          }
          let out = "";
          let ok = true;
          try {
            out = await executeTool(fnName, args);
          } catch (err) {
            ok = false;
            out = `工具执行失败：${err}`;
          }
          traces.push({ name: fnName, args, result: out.slice(0, 400), ok });
          convo.push({
            role: "tool",
            tool_call_id: String(tc.id || `call_${step}`),
            name: fnName,
            content: out.slice(0, 12000),
          });
        }
        continue;
      }

      const content = rawContent.trim();
      if (!content && traces.length) {
        return { reply: `已完成 ${traces.length} 项工作区工具操作。`, traces };
      }
      if (!content) throw new Error("AI 接口返回内容为空。");
      return { reply: content, traces };
    }
    return { reply: "已达到最大工具调用轮次，请查看上方工具执行记录。", traces };
  } finally {
    clearTimeout(timer);
    if (activeAbort === ab) activeAbort = null;
  }
}
