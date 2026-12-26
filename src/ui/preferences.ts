import { describeBridge, registerBridgeEndpoints, unregisterBridgeEndpoints } from "../bridge";
import { getEffectiveUiLang, getSettings, PREF_KEYS, setPref } from "../constants";
import { copyToClipboard, pickFile } from "../exporters";
import { getString } from "../locale";
import { registerMcpEndpoint, unregisterMcpEndpoint } from "../mcp";
import { registerReaderIntegrations, unregisterReaderIntegrations } from "../reader";
import { testAiConnection } from "../runtime/aiClient";
import { getStoreFilePath, notifyExternalZoteroChange } from "../runtime/store";
import { autoConfigureRuntimes, checkRequirements, DetectedBinary, RuntimeDiscoveryReport } from "../runtime/workers";
import { showToast } from "../toast";
import { syncAllProjectsToZoteroTree } from "../zoteroCollectionSync";
import { registerProjectColumn, unregisterProjectColumn } from "./customColumn";
import { registerItemPaneSection, unregisterItemPaneSection } from "./itemPane";
import { refreshToolbarButtons } from "./toolbar";
import { openWorkbench } from "./workbench";

declare const crypto: Crypto;

function generateToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function dispatchDomEvent(doc: Document, el: Element, type: string): void {
  try {
    const EvCtor = (doc.defaultView as any)?.Event || (globalThis as any).Event;
    if (typeof EvCtor === "function") {
      el.dispatchEvent(new EvCtor(type, { bubbles: true }));
    }
  } catch {
    // ignore
  }
}

function setInputValue(doc: Document, id: string, value: string, prefKey?: string): void {
  if (prefKey) setPref(prefKey, value);
  const el = doc.getElementById(id) as HTMLInputElement | null;
  if (!el) return;
  el.value = value;
  dispatchDomEvent(doc, el, "input");
  dispatchDomEvent(doc, el, "change");
}

function bindAction(doc: Document, id: string, fn: (ev: any) => void | Promise<void>): void {
  const node = doc.getElementById(id);
  if (!node || (node as any).__rhoBound) return;
  (node as any).__rhoBound = true;
  const wrapped = (ev: any) => {
    try {
      const res = fn(ev);
      if (res && typeof (res as Promise<void>).catch === "function") {
        void (res as Promise<void>).catch((err) => showToast(`操作失败：${err}`, "error", 5000));
      }
    } catch (err) {
      showToast(`操作失败：${err}`, "error", 5000);
    }
  };
  const tag = (node.tagName || "").toLowerCase();
  if (tag === "checkbox" || tag === "menulist") {
    node.addEventListener("command", wrapped);
  } else {
    node.addEventListener("command", wrapped);
    node.addEventListener("click", (ev) => {
      if (tag === "button" && ev.type === "click" && (ev.target as any)?.namespaceURI?.includes("xul")) return;
      wrapped(ev);
    });
  }
}

function populateCandidateSelect(
  doc: Document,
  selectId: string,
  inputId: string,
  prefKey: string,
  items: DetectedBinary[],
  currentValue: string,
): void {
  const sel = doc.getElementById(selectId) as HTMLSelectElement | null;
  if (!sel) return;
  sel.textContent = "";
  if (items.length <= 1) {
    sel.hidden = true;
    return;
  }
  sel.hidden = false;
  const placeholder = doc.createElementNS("http://www.w3.org/1999/xhtml", "option") as HTMLOptionElement;
  placeholder.value = "";
  placeholder.textContent = `切换已发现（${items.length}）`;
  sel.appendChild(placeholder);
  for (const item of items) {
    const opt = doc.createElementNS("http://www.w3.org/1999/xhtml", "option") as HTMLOptionElement;
    opt.value = item.path;
    opt.textContent = `${item.label} (${item.path})`;
    if (item.path.toLowerCase() === currentValue.toLowerCase()) opt.selected = true;
    sel.appendChild(opt);
  }
  if (!(sel as any).__rhoChangeBound) {
    (sel as any).__rhoChangeBound = true;
    sel.addEventListener("change", () => {
      if (sel.value) setInputValue(doc, inputId, sel.value, prefKey);
    });
  }
}

function renderDiscoverySummary(doc: Document, report: RuntimeDiscoveryReport, fillInputs: boolean): void {
  const cfg = getSettings();
  if (fillInputs) {
    if (cfg.rscriptPath) setInputValue(doc, "rho-pref-rscript", cfg.rscriptPath);
    if (cfg.pythonPath) setInputValue(doc, "rho-pref-python", cfg.pythonPath);
    if (cfg.agyPath) setInputValue(doc, "rho-pref-agy", cfg.agyPath);
    if (cfg.codexPath) setInputValue(doc, "rho-pref-codex", cfg.codexPath);
    if (cfg.cliAgentCmd) setInputValue(doc, "rho-pref-cli-agent", cfg.cliAgentCmd);
  }
  populateCandidateSelect(doc, "rho-pref-rscript-candidates", "rho-pref-rscript", PREF_KEYS.rscriptPath, report.rscripts, cfg.rscriptPath);
  populateCandidateSelect(doc, "rho-pref-python-candidates", "rho-pref-python", PREF_KEYS.pythonPath, report.pythons, cfg.pythonPath);
  populateCandidateSelect(doc, "rho-pref-cli-candidates", "rho-pref-cli-agent", PREF_KEYS.cliAgentCmd, report.cliAgents, cfg.cliAgentCmd);

  const out = doc.getElementById("rho-pref-runtimes-result");
  if (out) {
    const rTxt = report.rscript.available ? `R ${report.rscript.version || "已就绪"}` : "无 R";
    const pyTxt = report.python.available ? `Python ${report.python.version || "已就绪"}` : "无 Python";
    const agyTxt = report.agy?.available ? `Antigravity ${report.agy.version || "已就绪"}` : "无 agy";
    const codexTxt = report.codex?.available ? `Codex ${report.codex.version || "已就绪"}` : "无 codex";
    out.textContent = `内置 JS 就绪 · ${rTxt} · ${pyTxt} · ${agyTxt} · ${codexTxt}`;
  }
}

export function initPreferencesPane(win: Window): void {
  const doc = win.document;
  const isEn = () => getEffectiveUiLang() === "en";
  const storeBox = doc.getElementById("rho-pref-store-path");
  if (storeBox) {
    storeBox.textContent = isEn()
      ? `Local workspace store: ${getStoreFilePath()}`
      : `本地工作区存储路径：${getStoreFilePath()}`;
  }

  bindAction(doc, "rho-pref-open-btn", () => openWorkbench());

  bindAction(doc, "rho-pref-lang", (ev: any) => {
    const val = String(ev?.target?.value || (doc.getElementById("rho-pref-lang") as any)?.value || "zh");
    setPref(PREF_KEYS.uiLang, val);
    refreshToolbarButtons();
    registerProjectColumn();
    notifyExternalZoteroChange();
    showToast(
      val === "en"
        ? "Switched interface language to English."
        : val === "zh"
          ? "已切换界面语言为简体中文。"
          : "已设为跟随 Zotero 界面语言。",
      "success",
      2800,
    );
  });

  bindAction(doc, "rho-pref-sync-tree-btn", async () => {
    const inp = doc.getElementById("rho-pref-root-collection") as HTMLInputElement | null;
    if (inp?.value?.trim()) setPref(PREF_KEYS.rootCollectionName, inp.value.trim());
    const res = await syncAllProjectsToZoteroTree(true);
    if (res.skipped) {
      showToast(isEn() ? "Unable to sync Zotero collection tree." : "暂时无法同步 Zotero 分类树。", "info", 3200);
    } else {
      showToast(
        isEn()
          ? `Synced "${res.rootName}": ${res.projectCount} project(s), ${res.branchCount} branch(es) (${res.createdCount} created).`
          : `已同步「${res.rootName}」目录树：${res.projectCount} 个项目、${res.branchCount} 条分支（新建 ${res.createdCount} 个分类）。`,
        "success",
        4200,
      );
    }
  });

  bindAction(doc, "rho-pref-show-pane", (ev: any) => {
    const on = Boolean(ev.target?.checked);
    setPref(PREF_KEYS.showItemPane, on);
    if (on) registerItemPaneSection();
    else unregisterItemPaneSection();
  });

  bindAction(doc, "rho-pref-show-column", (ev: any) => {
    const on = Boolean(ev.target?.checked);
    setPref(PREF_KEYS.showCustomColumn, on);
    if (on) registerProjectColumn();
    else unregisterProjectColumn();
  });

  bindAction(doc, "rho-pref-show-toolbar", (ev: any) => {
    setPref(PREF_KEYS.showToolbarButton, Boolean(ev.target?.checked));
    refreshToolbarButtons();
  });

  bindAction(doc, "rho-pref-reader-actions", (ev: any) => {
    const on = Boolean(ev.target?.checked);
    setPref(PREF_KEYS.enableReaderActions, on);
    if (on) registerReaderIntegrations();
    else unregisterReaderIntegrations();
  });

  // Optional AI test
  bindAction(doc, "rho-pref-ai-test", async () => {
    const out = doc.getElementById("rho-pref-ai-result");
    if (out) out.textContent = "正在测试连接…";
    const url = (doc.getElementById("rho-pref-ai-url") as HTMLInputElement | null)?.value;
    const key = (doc.getElementById("rho-pref-ai-key") as HTMLInputElement | null)?.value;
    const model = (doc.getElementById("rho-pref-ai-model") as HTMLInputElement | null)?.value;
    const res = await testAiConnection(url, key, model);
    if (out) out.textContent = res.ok ? `✓ ${res.message}` : `✗ ${res.message}`;
  });

  // Auto-discover all paths button
  bindAction(doc, "rho-pref-auto-detect", async () => {
    const out = doc.getElementById("rho-pref-runtimes-result");
    if (out) out.textContent = "正在扫描本机 R / Python / Conda / CLI 路径…";
    const rep = await autoConfigureRuntimes(true);
    renderDiscoverySummary(doc, rep, true);
    showToast(
      `自动寻路完成：R(${rep.rscripts.length}) · Python(${rep.pythons.length}) · CLI(${rep.cliAgents.length})`,
      "success",
      4000,
    );
  });

  // Safe Windows & macOS FilePickers (pass Preferences window + valid masks)
  bindAction(doc, "rho-pref-rscript-browse", async () => {
    const p = await pickFile("选择 Rscript 可执行文件", [["可执行文件 (*.exe)", "*.exe"]], win);
    if (p) setInputValue(doc, "rho-pref-rscript", p, PREF_KEYS.rscriptPath);
  });

  bindAction(doc, "rho-pref-python-browse", async () => {
    const p = await pickFile("选择 Python 可执行文件", [["可执行文件 (*.exe)", "*.exe"]], win);
    if (p) setInputValue(doc, "rho-pref-python", p, PREF_KEYS.pythonPath);
  });

  bindAction(doc, "rho-pref-agy-browse", async () => {
    const p = await pickFile("选择 Antigravity CLI（agy.exe）", [["可执行文件", "*.exe; *.cmd"]], win);
    if (p) setInputValue(doc, "rho-pref-agy", p, PREF_KEYS.agyPath);
  });

  bindAction(doc, "rho-pref-codex-browse", async () => {
    const p = await pickFile("选择 Codex CLI（codex.exe / codex.cmd）", [["可执行/脚本", "*.exe; *.cmd; *.bat; *.ps1"]], win);
    if (p) setInputValue(doc, "rho-pref-codex", p, PREF_KEYS.codexPath);
  });

  bindAction(doc, "rho-pref-cli-browse", async () => {
    const p = await pickFile("选择其他 CLI 智能体（claude / gemini）", [["可执行/脚本", "*.exe; *.cmd; *.bat; *.ps1"]], win);
    if (p) setInputValue(doc, "rho-pref-cli-agent", p, PREF_KEYS.cliAgentCmd);
  });

  bindAction(doc, "rho-pref-check-runtimes", async () => {
    const out = doc.getElementById("rho-pref-runtimes-result");
    if (out) out.textContent = "正在检测本地环境…";
    const r = await checkRequirements();
    renderDiscoverySummary(doc, r, false);
  });

  // Automatically discover & fill blank paths shortly after Zotero finishes _syncFromPref!
  setTimeout(() => {
    const out = doc.getElementById("rho-pref-runtimes-result");
    if (out && !out.textContent) out.textContent = "正在自动探测本机路径…";
    void autoConfigureRuntimes(false)
      .then((rep) => renderDiscoverySummary(doc, rep, true))
      .catch(() => {});
  }, 160);

  // Optional local HTTP / MCP toggles
  bindAction(doc, "rho-pref-bridge-enabled", (ev: any) => {
    const on = Boolean(ev.target?.checked);
    setPref(PREF_KEYS.bridgeEnabled, on);
    if (on) registerBridgeEndpoints();
    else unregisterBridgeEndpoints();
    showToast(getString("toast-bridge-reloaded", undefined, "本地接口设置已更新。"), "info", 2800);
  });

  bindAction(doc, "rho-pref-mcp-enabled", (ev: any) => {
    const on = Boolean(ev.target?.checked);
    setPref(PREF_KEYS.mcpEnabled, on);
    if (on) registerMcpEndpoint();
    else unregisterMcpEndpoint();
    showToast(getString("toast-bridge-reloaded", undefined, "本地接口设置已更新。"), "info", 2800);
  });

  bindAction(doc, "rho-pref-gen-token-btn", () => {
    const tok = generateToken();
    setInputValue(doc, "rho-pref-token", tok, PREF_KEYS.bridgeToken);
    showToast(getString("toast-token-generated", undefined, "已生成新的 Bearer 令牌。"), "success", 3000);
  });

  bindAction(doc, "rho-pref-copy-bridge-btn", () => {
    copyToClipboard(JSON.stringify(describeBridge(), null, 2));
    showToast(getString("toast-copied-bridge", undefined, "已复制本地接口信息。"), "success", 3000);
  });
}
