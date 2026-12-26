import { buildCitationKey, extractYear } from "../core/index";
import type { ResearchProject } from "../runtime/store";
import {
  AppState,
  copyText,
  el,
  getPlugin,
  getZotero,
  insertAtCursor,
  listZoteroCollectionsTree,
  safeField,
} from "./context";
import { icon } from "./icons";

export interface ModalField {
  key: string;
  label: string;
  type?: "text" | "textarea" | "select" | "checkbox";
  placeholder?: string;
  defaultValue?: string;
  options?: Array<{ value: string; label: string }>;
  required?: boolean;
}

function getModalRoot(): HTMLElement {
  return document.getElementById("modal-root")!;
}

export function modalForm(opts: {
  title: string;
  fields: ModalField[];
  submitLabel?: string;
  cancelLabel?: string;
  note?: string;
}): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    const root = getModalRoot();
    root.textContent = "";
    const backdrop = el("div", { class: "modal-backdrop", role: "dialog", "aria-modal": "true" });
    const card = el("div", { class: "modal-card" });
    const head = el("div", { class: "modal-head" });
    head.appendChild(el("h3", {}, opts.title));
    const closeBtn = el("button", { type: "button", class: "icon-button", title: "关闭" });
    closeBtn.appendChild(icon("close", 15));
    head.appendChild(closeBtn);

    const body = el("div", { class: "modal-body" });
    if (opts.note) body.appendChild(el("p", { style: "font-size:12.5px;color:var(--color-muted);" }, opts.note));

    const inputs = new Map<string, HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>();
    let firstInput: HTMLElement | null = null;
    for (const f of opts.fields) {
      if (f.type === "checkbox") {
        const lbl = el("label", { class: "row", style: "cursor:pointer;font-size:12.5px;gap:8px;padding:4px 0;" });
        const cb = el("input", { type: "checkbox" }) as HTMLInputElement;
        cb.checked = f.defaultValue === "true" || f.defaultValue === "1";
        inputs.set(f.key, cb);
        lbl.append(cb, el("span", {}, f.label));
        body.appendChild(lbl);
        continue;
      }
      const wrap = el("div", { class: "col", style: "gap:4px;" });
      wrap.appendChild(el("label", { class: "field-label" }, f.label));
      let inp: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      if (f.type === "textarea") {
        inp = el("textarea", { style: "min-height:84px;", placeholder: f.placeholder || "" }) as HTMLTextAreaElement;
        inp.value = f.defaultValue || "";
      } else if (f.type === "select") {
        inp = el("select") as HTMLSelectElement;
        for (const o of f.options || []) {
          const opt = el("option", { value: o.value }, o.label);
          if (o.value === f.defaultValue) opt.selected = true;
          inp.appendChild(opt);
        }
      } else {
        inp = el("input", { type: "text", placeholder: f.placeholder || "" }) as HTMLInputElement;
        inp.value = f.defaultValue || "";
      }
      if (!firstInput) firstInput = inp;
      inputs.set(f.key, inp);
      wrap.appendChild(inp);
      body.appendChild(wrap);
    }

    const errEl = el("div", { style: "color:var(--color-failed);font-size:12px;", hidden: true });
    body.appendChild(errEl);

    const foot = el("div", { class: "modal-foot" });
    const cancelBtn = el("button", { type: "button" }, opts.cancelLabel || "取消");
    const okBtn = el("button", { type: "button", class: "primary" }, opts.submitLabel || "确定");
    foot.append(cancelBtn, okBtn);
    card.append(head, body, foot);
    backdrop.appendChild(card);
    root.appendChild(backdrop);

    const done = (val: Record<string, string> | null) => {
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      resolve(val);
    };
    const submit = () => {
      const out: Record<string, string> = {};
      for (const f of opts.fields) {
        const node = inputs.get(f.key);
        const val = f.type === "checkbox"
          ? ((node as HTMLInputElement)?.checked ? "true" : "false")
          : (node?.value ?? "");
        if (f.required && !val.trim()) {
          errEl.textContent = `请填写「${f.label}」`;
          errEl.hidden = false;
          node?.focus();
          return;
        }
        out[f.key] = val;
      }
      done(out);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); done(null); }
      if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey || (document.activeElement?.tagName !== "TEXTAREA"))) {
        ev.preventDefault();
        submit();
      }
    };
    document.addEventListener("keydown", onKey, true);
    closeBtn.addEventListener("click", () => done(null));
    cancelBtn.addEventListener("click", () => done(null));
    backdrop.addEventListener("click", (ev) => { if (ev.target === backdrop) done(null); });
    okBtn.addEventListener("click", submit);
    firstInput?.focus();
  });
}

export async function modalPrompt(
  title: string,
  label: string,
  defaultValue = "",
  placeholder = "",
): Promise<string | null> {
  const res = await modalForm({
    title,
    fields: [{ key: "v", label, defaultValue, placeholder, required: true }],
  });
  return res ? res.v.trim() : null;
}

export function modalConfirm(opts: {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
}): Promise<boolean> {
  return new Promise((resolve) => {
    const root = getModalRoot();
    root.textContent = "";
    const backdrop = el("div", { class: "modal-backdrop", role: "alertdialog", "aria-modal": "true" });
    const card = el("div", { class: "modal-card" });
    const head = el("div", { class: "modal-head" });
    head.appendChild(el("h3", {}, opts.title));
    const body = el("div", { class: "modal-body" });
    body.appendChild(el("p", { style: "font-size:13px;line-height:1.6;white-space:pre-wrap;" }, opts.message));
    const foot = el("div", { class: "modal-foot" });
    const cancelBtn = el("button", { type: "button" }, "取消");
    const okBtn = el("button", { type: "button", class: opts.danger ? "danger-btn" : "primary" }, opts.confirmLabel || "确认");
    foot.append(cancelBtn, okBtn);
    card.append(head, body, foot);
    backdrop.appendChild(card);
    root.appendChild(backdrop);

    const done = (v: boolean) => {
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      resolve(v);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") { ev.preventDefault(); done(false); }
      if (ev.key === "Enter") { ev.preventDefault(); done(true); }
    };
    document.addEventListener("keydown", onKey, true);
    cancelBtn.addEventListener("click", () => done(false));
    okBtn.addEventListener("click", () => done(true));
    backdrop.addEventListener("click", (ev) => { if (ev.target === backdrop) done(false); });
    okBtn.focus();
  });
}

export function modalAlert(title: string, bodyText: string): Promise<void> {
  return new Promise((resolve) => {
    const root = getModalRoot();
    root.textContent = "";
    const backdrop = el("div", { class: "modal-backdrop", role: "dialog", "aria-modal": "true" });
    const card = el("div", { class: "modal-card wide" });
    const head = el("div", { class: "modal-head" });
    head.appendChild(el("h3", {}, title));
    const closeBtn = el("button", { type: "button", class: "icon-button" });
    closeBtn.appendChild(icon("close", 15));
    head.appendChild(closeBtn);
    const body = el("div", { class: "modal-body" });
    body.appendChild(el("pre", { class: "console-out", style: "max-height:420px;" }, bodyText));
    const foot = el("div", { class: "modal-foot" });
    const okBtn = el("button", { type: "button", class: "primary" }, "关闭");
    foot.appendChild(okBtn);
    card.append(head, body, foot);
    backdrop.appendChild(card);
    root.appendChild(backdrop);

    const done = () => {
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      resolve();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" || ev.key === "Enter") { ev.preventDefault(); done(); }
    };
    document.addEventListener("keydown", onKey, true);
    closeBtn.addEventListener("click", done);
    okBtn.addEventListener("click", done);
    backdrop.addEventListener("click", (ev) => { if (ev.target === backdrop) done(); });
    okBtn.focus();
  });
}

export function openCitationPicker(
  editor: HTMLTextAreaElement,
  proj: ResearchProject,
  st: AppState,
): void {
  const z = getZotero();
  const plugin = getPlugin();
  const root = document.getElementById("cite-root")!;
  root.textContent = "";

  const backdrop = el("div", { class: "modal-backdrop", role: "dialog", "aria-modal": "true" });
  const card = el("div", { class: "modal-card wide" });
  const head = el("div", { class: "modal-head" });
  head.appendChild(el("h3", {}, "从 Zotero 插入引用 / 参考文献表"));
  const closeBtn = el("button", { type: "button", class: "icon-button", title: "关闭" });
  closeBtn.appendChild(icon("close", 15));
  head.appendChild(closeBtn);

  const body = el("div", { class: "modal-body" });
  const ctrl = el("div", { class: "row" });
  const colSel = el("select", { style: "max-width:200px;" }) as HTMLSelectElement;
  colSel.appendChild(el("option", { value: "__all__" }, "全部分类（我的文库）"));
  colSel.appendChild(el("option", { value: "__linked__" }, `仅项目关联文献（${st.papers.length}）`));
  for (const c of listZoteroCollectionsTree()) {
    const o = el("option", { value: c.key }, `${"　".repeat(Math.min(c.depth, 5))}${c.name}（${c.itemCount}）`);
    if (c.key === st.activeCollectionKey) o.selected = true;
    colSel.appendChild(o);
  }
  const searchIn = el("input", { type: "search", placeholder: "搜索标题、作者、年份、DOI…", style: "flex:1;" }) as HTMLInputElement;
  const styleSel = el("select", { style: "max-width:210px;" }) as HTMLSelectElement;
  const styles = plugin?.native?.listStyles?.() || [{ id: "http://www.zotero.org/styles/apa", title: "APA 7th" }];
  for (const s of styles) {
    const o = el("option", { value: s.id }, s.title);
    if (s.id === proj.manuscript.citationStyle) o.selected = true;
    styleSel.appendChild(o);
  }
  ctrl.append(colSel, searchIn, styleSel);

  const infoRow = el("div", { class: "row", style: "justify-content:space-between;" });
  const countEl = el("div", { style: "font-size:11.5px;color:var(--color-meta);" }, "请勾选至少一条 Zotero 文献（引用将插入当前编辑器光标处）");
  const quickSel = el("div", { class: "row", style: "gap:6px;" });
  const bSelAll = el("button", { type: "button", class: "small-button" }, "全选当前列表");
  const bClrSel = el("button", { type: "button", class: "small-button" }, "清空");
  quickSel.append(bSelAll, bClrSel);
  infoRow.append(countEl, quickSel);

  const resultsEl = el("div", { class: "cite-results" });
  body.append(ctrl, infoRow, resultsEl);

  const foot = el("div", { class: "modal-foot", style: "justify-content:space-between;" });
  const bCopy = el("button", { type: "button" }, "复制 [@key]");
  const footR = el("div", { class: "row", style: "gap:6px;" });
  const bKey = el("button", { type: "button" }, "插入 [@key]");
  const bBib = el("button", { type: "button" }, "插入参考文献表");
  const bFmt = el("button", { type: "button", class: "primary" }, "插入文内引用");
  footR.append(bKey, bBib, bFmt);
  foot.append(bCopy, footR);
  card.append(head, body, foot);
  backdrop.appendChild(card);
  root.appendChild(backdrop);

  const selectedKeys = new Set<string>();
  let currentItems: any[] = [];
  const updateCount = () => { countEl.textContent = `已选择 ${selectedKeys.size} 条文献（当前列表 ${currentItems.length} 条）`; };
  const close = () => {
    document.removeEventListener("keydown", onKey, true);
    backdrop.remove();
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") { ev.preventDefault(); close(); }
  };
  document.addEventListener("keydown", onKey, true);
  closeBtn.addEventListener("click", close);
  backdrop.addEventListener("click", (ev) => { if (ev.target === backdrop) close(); });

  const renderRows = (items: any[]) => {
    currentItems = items;
    resultsEl.textContent = "";
    if (!items.length) {
      resultsEl.appendChild(el("div", { class: "empty-state", style: "padding:18px;" }, "未找到匹配的文献。"));
      updateCount();
      return;
    }
    for (const item of items) {
      const row = el("label", { class: "cite-row" });
      const cb = el("input", { type: "checkbox" }) as HTMLInputElement;
      cb.checked = selectedKeys.has(item.key);
      cb.addEventListener("change", () => {
        if (cb.checked) selectedKeys.add(item.key);
        else selectedKeys.delete(item.key);
        updateCount();
      });
      const info = el("div", { class: "col", style: "gap:2px;" });
      info.appendChild(el("div", { style: "font-weight:600;font-size:12.5px;" }, safeField(item, "title") || item.key));
      const authors = (item.getCreators?.() || []).map((c: any) => c.lastName || c.name).filter(Boolean).slice(0, 3).join(", ");
      const venue = safeField(item, "publicationTitle") || safeField(item, "bookTitle");
      info.appendChild(el("div", { style: "font-size:11px;color:var(--color-meta);" }, `${authors || "未知作者"} · ${extractYear(safeField(item, "date")) || "无年份"}${venue ? ` · ${venue}` : ""}`));
      row.append(cb, info);
      resultsEl.appendChild(row);
    }
    updateCount();
  };

  const runSearch = async () => {
    const q = searchIn.value.trim().toLowerCase();
    const colKey = colSel.value;
    if (colKey === "__linked__") {
      renderRows(
        st.papers
          .filter((p) => !q || p.title.toLowerCase().includes(q) || p.authors.toLowerCase().includes(q) || p.year.includes(q) || p.DOI.toLowerCase().includes(q))
          .map((p) => p.item),
      );
      return;
    }
    if (colKey !== "__all__" && z?.Collections?.getByLibraryAndKey) {
      try {
        const col = z.Collections.getByLibraryAndKey(z.Libraries.userLibraryID, colKey);
        const raw = (col?.getChildItems?.(false) || []).filter((i: any) => i && !i.deleted && i.isRegularItem?.());
        renderRows(
          raw.filter((it: any) => {
            if (!q) return true;
            const hay = `${safeField(it, "title")} ${safeField(it, "date")} ${safeField(it, "DOI")} ${(it.getCreators?.() || []).map((c: any) => `${c.lastName || ""} ${c.name || ""}`).join(" ")}`.toLowerCase();
            return hay.includes(q);
          }),
        );
        return;
      } catch {
        // fall through
      }
    }
    if (!z?.Search) {
      renderRows(st.papers.map((p) => p.item));
      return;
    }
    try {
      const s = new z.Search();
      s.libraryID = z.Libraries.userLibraryID;
      s.addCondition("itemType", "isNot", "attachment");
      s.addCondition("itemType", "isNot", "note");
      s.addCondition("itemType", "isNot", "annotation");
      if (q) s.addCondition("quicksearch-titleCreatorYear", "contains", searchIn.value.trim());
      const ids: number[] = await s.search();
      const items = (ids.length ? z.Items.get(ids.slice(0, 80)) || [] : []).filter(
        (i: any) => i && !i.deleted && i.isRegularItem?.(),
      );
      renderRows(items);
    } catch {
      renderRows(st.papers.map((p) => p.item));
    }
  };

  bSelAll.addEventListener("click", () => {
    for (const it of currentItems) selectedKeys.add(it.key);
    renderRows(currentItems);
  });
  bClrSel.addEventListener("click", () => {
    selectedKeys.clear();
    renderRows(currentItems);
  });

  const getChosen = () =>
    [...selectedKeys]
      .map((k) => z?.Items?.getByLibraryAndKey?.(z.Libraries.userLibraryID, k) || currentItems.find((i) => i.key === k) || st.papers.find((p) => p.key === k)?.item)
      .filter(Boolean);

  colSel.addEventListener("change", () => void runSearch());
  searchIn.addEventListener("input", () => void runSearch());

  bCopy.addEventListener("click", () => {
    const items = getChosen();
    if (!items.length) { st.toast("请至少选择一条文献。"); return; }
    const fmt = plugin?.native?.getSettings?.()?.citeKeyFormat || "authorYear";
    const keys = items.map((it: any) => {
      const date = safeField(it, "date");
      return `@${buildCitationKey({ key: it.key, creators: it.getCreators?.() || [], year: extractYear(date), date, title: safeField(it, "title"), extra: safeField(it, "extra") }, fmt)}`;
    });
    copyText(`[${keys.join("; ")}]`);
    st.toast(`已复制 [${keys.join("; ")}]`);
  });

  bKey.addEventListener("click", () => {
    const items = getChosen();
    if (!items.length) { st.toast("请至少选择一条文献。"); return; }
    const fmt = plugin?.native?.getSettings?.()?.citeKeyFormat || "authorYear";
    const keys = items.map((it: any) => {
      const date = safeField(it, "date");
      return `@${buildCitationKey({ key: it.key, creators: it.getCreators?.() || [], year: extractYear(date), date, title: safeField(it, "title"), extra: safeField(it, "extra") }, fmt)}`;
    });
    insertAtCursor(editor, `[${keys.join("; ")}]`);
    st.toast("已插入引用键。");
    close();
  });

  bFmt.addEventListener("click", async () => {
    const items = getChosen();
    if (!items.length) { st.toast("请至少选择一条文献。"); return; }
    const styleId = styleSel.value || proj.manuscript.citationStyle;
    await plugin?.store?.updateManuscript?.(proj.id, { citationStyle: styleId });
    const txt = plugin?.native?.formatCSL?.(items, styleId, "citation");
    if (txt) {
      insertAtCursor(editor, txt);
      st.toast("已插入文内引用。");
    } else {
      st.toast("未返回格式化引文。");
    }
    close();
  });

  bBib.addEventListener("click", async () => {
    const items = getChosen();
    if (!items.length) { st.toast("请至少选择一条文献。"); return; }
    const styleId = styleSel.value || proj.manuscript.citationStyle;
    await plugin?.store?.updateManuscript?.(proj.id, { citationStyle: styleId });
    const txt = plugin?.native?.formatCSL?.(items, styleId, "bibliography");
    if (txt) {
      insertAtCursor(editor, `\n\n## 参考文献\n\n${txt}\n`);
      st.toast("已插入参考文献表。");
    } else {
      st.toast("未返回参考文献表。");
    }
    close();
  });

  void runSearch();
  searchIn.focus();
}

export function openCommandPalette(proj: ResearchProject | null, st: AppState): void {
  const root = document.getElementById("palette-root")!;
  root.textContent = "";
  const backdrop = el("div", { class: "modal-backdrop", role: "dialog", "aria-modal": "true" });
  const card = el("div", { class: "modal-card" });
  const head = el("div", { class: "modal-head" });
  const inp = el("input", { type: "search", placeholder: "跳转到项目、页面、文件、分支或操作…", style: "flex:1;border:0;background:transparent;outline:none;font-size:14px;" }) as HTMLInputElement;
  const closeBtn = el("button", { type: "button", class: "icon-button" });
  closeBtn.appendChild(icon("close", 15));
  head.append(icon("search", 15), inp, closeBtn);
  const list = el("div", { class: "modal-body", style: "gap:4px;max-height:380px;" });
  card.append(head, list);
  backdrop.appendChild(card);
  root.appendChild(backdrop);

  type Cmd = { group: string; title: string; run: () => void };
  const cmds: Cmd[] = [
    { group: "导航", title: "所有项目", run: () => st.setRoute("home") },
  ];
  if (proj) {
    cmds.push(
      { group: "页面", title: "概览", run: () => st.setRoute("overview") },
      { group: "页面", title: "工作台（文件 / 表格 / 图表 / 笔记本 / 终稿）", run: () => st.setRoute("studio") },
      { group: "页面", title: "Zotero 文库（浏览分类、文献、PDF 批注与一键引用）", run: () => st.setRoute("library") },
      { group: "页面", title: "图谱（发现 / 工作 DAG）", run: () => st.setRoute("graph") },
      { group: "页面", title: "研究（文献矩阵 / 分支树 / 证据）", run: () => st.setRoute("research") },
      { group: "页面", title: "技能库与证据包 ZIP", run: () => st.setRoute("skills") },
      { group: "页面", title: "审阅中心（DOCX / 分支交接 / 图片批注）", run: () => st.setRoute("review") },
      { group: "操作", title: "自动寻找并配置本机 Antigravity / Codex / R / Python 路径", run: () => openRuntimeSettingsModal(st) },
      { group: "智能体", title: "直连 Antigravity 智能体 (agy)", run: () => { window.dispatchEvent(new CustomEvent("rho:open-agent-engine", { detail: { engine: "antigravity" } })); } },
      { group: "智能体", title: "直连 Codex 智能体 (codex)", run: () => { window.dispatchEvent(new CustomEvent("rho:open-agent-engine", { detail: { engine: "codex" } })); } },
      { group: "技能", title: "自动搜索本机软件技能库（Antigravity / Codex / .agents / Claude）", run: () => st.setRoute("skills") },
      { group: "操作", title: "加载完整示例研究文件包（CSV v1/v2、R/Py/JS、SVG、HTML、带修订 DOCX）", run: () => void getPlugin()?.store?.populateSampleResearchPack?.(proj.id, false).then((r: { created: string[]; skipped: string[] }) => { st.toast(`已加载示例包：新建 ${r.created.length} 个文件，跳过 ${r.skipped.length} 个已有文件。`); return st.reload(); }) },
      { group: "视图", title: "在工作台打开：Zotero 文库", run: () => { st.openTab({ id: "library", kind: "library", title: "Zotero 文库" }); st.setRoute("studio"); } },
      { group: "视图", title: "在工作台打开：笔记本与终端", run: () => { st.openTab({ id: "notebook", kind: "notebook", title: "笔记本与终端" }); st.setRoute("studio"); } },
      { group: "视图", title: "在工作台打开：终稿写作", run: () => { st.openTab({ id: "manuscript", kind: "manuscript", title: "终稿写作" }); st.setRoute("studio"); } },
      { group: "视图", title: "在工作台打开：交互图表", run: () => { st.openTab({ id: "chart", kind: "chart", title: "交互图表" }); st.setRoute("studio"); } },
      { group: "视图", title: "在工作台打开：文献对比矩阵", run: () => { st.openTab({ id: "matrix", kind: "matrix", title: "对比矩阵" }); st.setRoute("studio"); } },
      { group: "面板", title: "切换右侧「智能体 / 递归分支」面板 (Ctrl+/)", run: () => { st.drawer = st.drawer === "agent" ? null : "agent"; st.render(); } },
      { group: "面板", title: "切换右侧「项目笔记」面板", run: () => { st.drawer = st.drawer === "notes" ? null : "notes"; st.render(); } },
      { group: "Zotero 协同", title: "切换 Zotero 主窗口「Rho 随行研究侧栏」 (Alt+Shift+S)", run: () => { getPlugin()?.zotero?.toggleSidePanel?.(); st.toast("已切换 Zotero 主窗口随行研究侧栏。"); } },
      { group: "帮助", title: "快捷键与全功能操作指南 (?)", run: () => openShortcutsHelpModal(st) },
    );
    for (const f of st.files.slice(0, 60)) {
      cmds.push({ group: "文件", title: f.path, run: () => { st.openFileInStudio(f.path); st.setRoute("studio"); } });
    }
    for (const b of proj.branches.filter((x) => x.status !== "trashed").slice(0, 40)) {
      cmds.push({ group: "分支", title: b.title, run: () => { st.activeBranchId = b.id; st.drawer = "agent"; st.render(); } });
    }
  }
  for (const p of st.ws?.projects || []) {
    cmds.push({
      group: "切换项目",
      title: p.name,
      run: () => void getPlugin()?.store?.setActiveProject?.(p.id).then(() => { st.setRoute("overview"); return st.reload(); }),
    });
  }

  const close = () => { document.removeEventListener("keydown", onKey, true); backdrop.remove(); };
  const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); close(); } };
  document.addEventListener("keydown", onKey, true);
  closeBtn.addEventListener("click", close);
  backdrop.addEventListener("click", (ev) => { if (ev.target === backdrop) close(); });

  const draw = () => {
    const q = inp.value.trim().toLowerCase();
    list.textContent = "";
    const hits = cmds.filter((c) => !q || c.title.toLowerCase().includes(q) || c.group.toLowerCase().includes(q)).slice(0, 40);
    if (!hits.length) {
      list.appendChild(el("div", { class: "empty-state", style: "padding:18px;" }, "没有匹配项。"));
      return;
    }
    for (const c of hits) {
      const btn = el("button", { type: "button", class: "pop-item" });
      btn.append(el("span", { class: "pill" }, c.group), el("span", { style: "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" }, c.title));
      btn.addEventListener("click", () => { close(); c.run(); });
      list.appendChild(btn);
    }
  };
  inp.addEventListener("input", draw);
  draw();
  inp.focus();
}

export function openRuntimeSettingsModal(st: AppState): void {
  const plugin = getPlugin();
  const root = getModalRoot();
  root.textContent = "";

  const backdrop = el("div", { class: "modal-backdrop", role: "dialog", "aria-modal": "true" });
  const card = el("div", { class: "modal-card wide" });
  const head = el("div", { class: "modal-head" });
  head.appendChild(el("h3", {}, "运行环境检测与路径自动寻找（Antigravity / Codex / R / Python）"));
  const closeBtn = el("button", { type: "button", class: "icon-button", title: "关闭" });
  closeBtn.appendChild(icon("close", 15));
  head.appendChild(closeBtn);

  const body = el("div", { class: "modal-body" });
  const statusLine = el("div", { class: "surface-card", style: "padding:10px 12px;font-size:12.5px;background:var(--color-canvas);" }, "正在自动扫描本机 Antigravity (agy)、Codex、R、Python、Conda 与其他 CLI 智能体路径…");

  const mkPickerRow = (label: string, prefKey: string, browseTitle: string, masks: Array<[string, string]>) => {
    const wrap = el("div", { class: "col", style: "gap:5px;" });
    wrap.appendChild(el("label", { class: "field-label" }, label));
    const row = el("div", { class: "row", style: "gap:6px;" });
    const inp = el("input", { type: "text", class: "mono", style: "flex:1;font-size:12px;", placeholder: "自动探测或手动选择…" }) as HTMLInputElement;
    const sel = el("select", { style: "max-width:210px;font-size:12px;", hidden: true }) as HTMLSelectElement;
    const bBrowse = el("button", { type: "button", class: "small-button" }, "浏览…");
    bBrowse.addEventListener("click", async () => {
      const p = await plugin?.actions?.pickFile?.(browseTitle, masks);
      if (p) { inp.value = p; plugin?.native?.setPref?.(prefKey, p); st.toast(`已更新路径：${p}`); }
    });
    sel.addEventListener("change", () => {
      if (sel.value) { inp.value = sel.value; plugin?.native?.setPref?.(prefKey, sel.value); }
    });
    row.append(inp, sel, bBrowse);
    wrap.appendChild(row);
    return { wrap, inp, sel, prefKey };
  };

  const agyRow = mkPickerRow("Antigravity 智能体路径（自动探测 ~/.gemini/bin/agy.exe）", "extensions.zotero.rhoZotero.agyPath", "选择 Antigravity CLI (agy.exe)", [["可执行文件", "*.exe; *.cmd"]]);
  const codexRow = mkPickerRow("Codex 智能体路径（自动探测原生 codex.exe / codex.cmd）", "extensions.zotero.rhoZotero.codexPath", "选择 Codex CLI (codex.exe / codex.cmd)", [["可执行/脚本", "*.exe; *.cmd; *.bat; *.ps1"]]);
  const rRow = mkPickerRow("Rscript 路径（支持 R 4.x / Conda R）", "extensions.zotero.rhoZotero.rscriptPath", "选择 Rscript 可执行文件", [["可执行文件 (*.exe)", "*.exe"]]);
  const pyRow = mkPickerRow("Python 路径（自动跳过 WindowsApps 假壳，支持 Conda / pyenv / uv）", "extensions.zotero.rhoZotero.pythonPath", "选择 Python 可执行文件", [["可执行文件 (*.exe)", "*.exe"]]);
  const cliRow = mkPickerRow("其他本机 CLI 智能体（Claude Code / Gemini CLI）", "extensions.zotero.rhoZotero.cliAgentCmd", "选择 CLI 可执行文件", [["可执行/脚本", "*.exe; *.cmd; *.bat; *.ps1"]]);

  const fillRow = (rowObj: typeof rRow, val: string, candidates: Array<{ path: string; label: string }>) => {
    rowObj.inp.value = val || "";
    rowObj.sel.textContent = "";
    if (candidates.length > 1) {
      rowObj.sel.hidden = false;
      rowObj.sel.appendChild(el("option", { value: "" }, `切换已发现（${candidates.length}）`));
      for (const c of candidates) {
        const o = el("option", { value: c.path }, `${c.label} · ${c.path}`);
        if (c.path.toLowerCase() === (val || "").toLowerCase()) o.selected = true;
        rowObj.sel.appendChild(o);
      }
    } else {
      rowObj.sel.hidden = true;
    }
  };

  const runScan = async (overwrite: boolean) => {
    statusLine.textContent = "正在扫描系统环境变量、注册表、.gemini/bin、npm/@openai/codex、Conda、Python 与 R 目录…";
    try {
      const rep = plugin?.workers?.autoConfigureRuntimes
        ? await plugin.workers.autoConfigureRuntimes(overwrite)
        : await plugin?.workers?.checkRequirements?.();
      const cfg = plugin?.native?.getSettings?.() || {};
      fillRow(agyRow, cfg.agyPath || rep?.agy?.path || "", (rep?.cliAgents || []).filter((c: any) => c.toolName === "antigravity"));
      fillRow(codexRow, cfg.codexPath || rep?.codex?.path || "", (rep?.cliAgents || []).filter((c: any) => c.toolName === "codex"));
      fillRow(rRow, cfg.rscriptPath || rep?.rscript?.path || "", rep?.rscripts || []);
      fillRow(pyRow, cfg.pythonPath || rep?.python?.path || "", rep?.pythons || []);
      fillRow(cliRow, cfg.cliAgentCmd || rep?.cliAgent?.path || "", rep?.cliAgents || []);
      const lines = [
        `Zotero 版本：${rep?.zoteroVersion || "未知"} · 数据目录可写：${rep?.dataDirWritable ? "正常" : "不可写"}`,
        `Antigravity (agy)：${rep?.agy?.available ? `✓ 已就绪（v${rep.agy.version || ""} · ${rep.agy.path}）` : "未检测到"}`,
        `OpenAI Codex：${rep?.codex?.available ? `✓ 已就绪（v${rep.codex.version || ""} · ${rep.codex.path}）` : "未检测到"}`,
        `Rscript：${rep?.rscript?.available ? `✓ 已找到 ${rep.rscripts?.length || 1} 个（当前 ${rep.rscript.version || ""}）` : "未检测到"}`,
        `Python：${rep?.python?.available ? `✓ 已找到 ${rep.pythons?.length || 1} 个（当前 ${rep.python.version || ""}）` : "未检测到"}`,
      ];
      statusLine.textContent = lines.join("\n");
      statusLine.style.whiteSpace = "pre-line";
    } catch (err) {
      statusLine.textContent = `扫描异常：${err}`;
    }
  };

  body.append(statusLine, agyRow.wrap, codexRow.wrap, rRow.wrap, pyRow.wrap, cliRow.wrap);

  const foot = el("div", { class: "modal-foot", style: "justify-content:space-between;" });
  const bRescan = el("button", { type: "button", class: "verified-btn" }, "自动寻找并覆盖全部路径");
  bRescan.addEventListener("click", () => void runScan(true));
  const fRight = el("div", { class: "row", style: "gap:6px;" });
  const bSave = el("button", { type: "button", class: "primary" }, "保存路径");
  const bClose = el("button", { type: "button" }, "关闭");
  fRight.append(bSave, bClose);
  foot.append(bRescan, fRight);
  card.append(head, body, foot);
  backdrop.appendChild(card);
  root.appendChild(backdrop);

  const close = () => { document.removeEventListener("keydown", onKey, true); backdrop.remove(); };
  const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); close(); } };
  document.addEventListener("keydown", onKey, true);
  closeBtn.addEventListener("click", close);
  bClose.addEventListener("click", close);
  backdrop.addEventListener("click", (ev) => { if (ev.target === backdrop) close(); });
  bSave.addEventListener("click", () => {
    plugin?.native?.setPref?.(agyRow.prefKey, agyRow.inp.value.trim());
    plugin?.native?.setPref?.(codexRow.prefKey, codexRow.inp.value.trim());
    plugin?.native?.setPref?.(rRow.prefKey, rRow.inp.value.trim());
    plugin?.native?.setPref?.(pyRow.prefKey, pyRow.inp.value.trim());
    plugin?.native?.setPref?.(cliRow.prefKey, cliRow.inp.value.trim());
    st.toast("已保存 Antigravity / Codex / R / Python 路径设置。");
    close();
  });

  void runScan(false);
}

export function openShortcutsHelpModal(_st: AppState): void {
  const root = getModalRoot();
  root.textContent = "";

  const backdrop = el("div", { class: "modal-backdrop", role: "dialog", "aria-modal": "true" });
  const card = el("div", { class: "modal-card wide" });
  const head = el("div", { class: "modal-head" });
  head.appendChild(el("h3", {}, "Zotero-Rho-research v3.1 快捷键与旗舰功能指南"));
  const closeBtn = el("button", { type: "button", class: "icon-button", title: "关闭" });
  closeBtn.appendChild(icon("close", 15));
  head.appendChild(closeBtn);

  const body = el("div", { class: "modal-body", style: "gap:12px;" });
  const sections: Array<{ title: string; rows: Array<[string, string]> }> = [
    {
      title: "一、Zotero 主窗口与阅读器深度协同",
      rows: [
        ["Alt + Shift + R", "在 Zotero 标签页或独立窗口打开完整研究工作台"],
        ["Alt + Shift + S", "在 Zotero 主界面右侧停靠 / 收起「Rho 随行研究侧栏」（支持 Shift+点击工具栏按钮）"],
        ["Alt + Shift + J", "一键复制当前选中 Zotero 条目为研究 JSON (v2)"],
        ["PDF 阅读器 ρ 按钮", "选中文字即刻剪藏至当前项目证据库，或点击批注栏顶部「ρ 收录全部批注」"],
        ["主文献表「Rho 研究项目」列", "实时显示每篇文献所属 Rho 项目及对比矩阵提取完成状态（● 项目名 ✓）"],
      ],
    },
    {
      title: "二、工作台全局高效快捷键",
      rows: [
        ["Ctrl + K", "唤出全局搜索与命令面板（秒跳任意页面、文件、分支、Zotero 协同动作）"],
        ["Ctrl + /", "展开 / 收起右侧「流式智能体与 32 层递归研究分支」面板（支持拖动边缘无级调宽）"],
        ["Ctrl + B", "收起 / 展开左侧 244px 项目与文件树导航栏"],
        ["Ctrl + J", "在工作台一键打开「多单元交互笔记本（内置 JS / R / Python）」"],
        ["Ctrl + S", "立即保存当前活跃文稿 / 代码 / 笔记并写入 SHA-256 版本历史"],
        ["Ctrl + Enter", "运行当前笔记本单元格，或发送智能体消息 / 离线科研指令"],
        ["?", "在非输入框焦点下按 ? 随时打开本操作指南"],
      ],
    },
    {
      title: "三、零依赖科研能力与离线指令速查",
      rows: [
        ["/help · /summary · /files", "智能体输入框内置零网络科研指令，随时汇总项目进度与文件清单"],
        ["/skills · /stat · /diff", "自动搜索本机 Antigravity / Codex / .agents 技能库，或对 CSV 做统计画像与 Diff"],
        ["Antigravity / Codex 直连", "右侧智能体直接切换 agy.exe 与原生 codex.exe（自动 --skip-git-repo-check + 技能挂载）"],
        ["/extract · /audit", "离线从 PDF 全文+摘要自动抽取对比矩阵空白项 · 核查终稿 [@key] 引用完整性"],
        ["代码块「▶ 送入笔记本运行」", "智能体、笔记或终稿中的 JS / R / Python 代码块均可一键送入笔记本执行"],
        ["双向同步 Zotero 独立笔记", "项目笔记与终稿支持幂等双向更新同一条 Zotero 笔记，零重复污染"],
      ],
    },
  ];

  for (const sec of sections) {
    const box = el("div", { class: "surface-card col", style: "padding:10px 13px;gap:7px;" });
    box.appendChild(el("strong", { style: "font-size:12.8px;color:var(--color-accent-strong);" }, sec.title));
    for (const [k, desc] of sec.rows) {
      const r = el("div", { class: "row", style: "justify-content:space-between;align-items:baseline;gap:12px;font-size:12.2px;" });
      r.append(
        el("span", { class: "kbd-chip", style: "flex:none;" }, k),
        el("span", { style: "flex:1;color:var(--color-muted);text-align:right;" }, desc),
      );
      box.appendChild(r);
    }
    body.appendChild(box);
  }

  const foot = el("div", { class: "modal-foot" });
  const okBtn = el("button", { type: "button", class: "primary" }, "开始高效研究");
  foot.appendChild(okBtn);
  card.append(head, body, foot);
  backdrop.appendChild(card);
  root.appendChild(backdrop);

  const close = () => { document.removeEventListener("keydown", onKey, true); backdrop.remove(); };
  const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape" || ev.key === "Enter") { ev.preventDefault(); close(); } };
  document.addEventListener("keydown", onKey, true);
  closeBtn.addEventListener("click", close);
  okBtn.addEventListener("click", close);
  backdrop.addEventListener("click", (ev) => { if (ev.target === backdrop) close(); });
  okBtn.focus();
}
