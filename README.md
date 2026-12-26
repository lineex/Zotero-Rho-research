<p align="center">
  <img src="addon/content/icons/icon.svg" width="92" alt="Zotero-Rho-research 图标" />
</p>

<h1 align="center">Zotero-Rho-research</h1>

<p align="center">
  <strong>零依赖、纯中文、纯原生 Zotero 7–11 旗舰科研工作台插件</strong><br />
  100% 原生复刻 Rho 科研工作流与视觉设计 · 直连 Antigravity (<code>agy</code>) 与 OpenAI Codex 智能体 · 自动发现本机多软件 <code>SKILL.md</code> 技能库
</p>

<p align="center">
  <a href="https://github.com/lineex/Zotero-Rho-research/releases/latest">
    <img src="https://img.shields.io/badge/版本-v3.1.0-5046c8?style=flat-square" alt="版本 v3.1.0" />
  </a>
  <img src="https://img.shields.io/badge/Zotero-7%20--%2011-168361?style=flat-square" alt="支持 Zotero 7-11" />
  <img src="https://img.shields.io/badge/架构-零外部依赖%20纯原生-2558b8?style=flat-square" alt="零外部依赖" />
  <img src="https://img.shields.io/badge/界面-100%25%20简体中文-a96210?style=flat-square" alt="100% 简体中文" />
  <img src="https://img.shields.io/badge/协议-AGPL--3.0--or--later-676a79?style=flat-square" alt="AGPL-3.0" />
</p>

---

## 简介

**Zotero-Rho-research** 是一款完全运行在 Zotero 7–11 进程内部的 **单文件 `.xpi` 零依赖原生科研工作台插件**——无需启动外部 Rho 后端、无需单独运行 Node.js 服务、无需配置端口即可离线使用全部核心功能。

插件集成了 **多项目研究工作台、Zotero 分类直查与 PDF 全文检索、对比矩阵离线自动提取、32 层递归研究分支与 SHA-256 交接、原生 Word (`.docx`) 修订审阅、CSV 表格 Diff 与统计检验、交互式箱线图/回归图表、多单元 JS/R/Python 笔记本、富格式学术终稿写作**，并原生打通本机 **Antigravity (`agy`)、OpenAI Codex、Claude Code、Gemini CLI** 与全盘 **多软件 `SKILL.md` 技能自动搜索与挂载**。

---

## 界面预览

### 1. 三栏 Zotero 文库直查 · PDF 全文实时解析与关键词检索
支持直接浏览 Zotero 全部分类与子分类树，调用 `Zotero.Fulltext` 与 `Zotero.PDFWorker` 实时解析未建索引的 PDF 全文、检索高亮上下文片段，并一键插入 `[@citeKey]`、CSL 文内引文或参考文献表至任意编辑器光标处。

![Zotero 文库与 PDF 全文检索](docs/screenshots/zotero-library-fulltext.png)

### 2. 文献对比提取矩阵 · 零网络全文自动抽取
内置中英文循证启发式抽取引擎，离线即可从关联文献的 PDF 全文、摘要与高亮批注中自动识别 **研究设计（RCT / 队列 / Meta 分析）、样本量、干预/暴露、主要结局效应量（OR/HR/RR/95% CI）与局限性**，亦支持接入 AI 模型深度抽取及为项目文献批量打 Zotero 原生标签。

![文献对比提取矩阵自动抽取](docs/screenshots/literature-matrix-auto.png)

### 3. 左右分栏学术写作 · 章节大纲 · 分组箱线图（5 套主题 × 浅/深色）
内置墨靛、鼠尾草绿、暖纸、石墨灰、黑曜石 5 套高对比度科研主题（均支持系统/浅色/深色），提供学术 Markdown 排版工具栏、双向定位章节大纲、引用完整性核查、幂等双向同步 Zotero 独立笔记，以及分组箱线图、线性回归拟合趋势线（含 $R^2$）与一键保存至 `figures/`。

![黑曜石深色分栏写作与分组箱线图](docs/screenshots/dark-split-studio-boxplot.png)

---

## 核心功能全景

### 一、Zotero 7–11 深度原生协同
- **主文献表「Rho 研究项目」状态列**：在 Zotero 主界面直接显示每篇文献所属项目及对比矩阵提取进度（`● 项目名 ✓`），可在首选项一键开关。
- **可停靠「Rho 随行研究侧栏」（`Alt+Shift+S`）**：在 Zotero 主界面右侧常驻轻量随行栏（亦支持 `Shift + 左键` 点击工具栏 `Rho` 图标），阅读文献或 PDF 时一键加入项目、收录批注、提取全文与随手速记。
- **PDF 阅读器深度集成**：划词浮动 `ρ` 一键剪藏按钮、批注右键菜单，以及阅读器批注侧栏顶部「`ρ 收录全部批注` + `工作台`」快捷栏。
- **顶栏实时焦点联动胶囊 & `Zotero.Notifier` 自动同步**：工作台顶部实时感知当前打开的 PDF 标签页或选中的文献条目，Zotero 中的高亮、分类与标签修改自动软刷新同步到工作台。

### 二、Antigravity (`agy`) 与 Codex 智能体直连 + 多软件技能自动搜索
- **本机智能体原生直连（零中转服务）**：
  - **Antigravity (`agy`)**：自动探测 `~/.gemini/bin/agy.exe` 等路径，支持 `auto` / `accept-edits` / `plan` 执行模式、多目录 `--add-dir`、超长上下文自动文件交接与实时流式输出。
  - **OpenAI Codex (`codex`)**：优先自动探测 Windows 原生 Rust `codex.exe`（绕过 `.cmd/.ps1` 编码与 `PATH` 问题），自动启用 `--skip-git-repo-check`、`workspace-write / read-only` 沙箱、无损 UTF-8 `stdin` 传输与 `-o` 净文本回传。
  - **多引擎自由切换**：同时支持 **SSE 实时流式 AI API（OpenAI / DeepSeek / Gemini / Ollama + 工作区工具调用）**、**Claude Code / Gemini CLI** 与 **零网络离线科研指令**（`/help`、`/skills`、`/stat`、`/diff`、`/cite`、`/extract`、`/audit`、`/code`）。
- **本机多软件 `SKILL.md` 技能库自动扫描与挂载**：
  - 自动扫描并分类索引本机 **Antigravity**（`~/.gemini/config/skills`、`~/.gemini/config/plugins/*/skills`、内置技能）、**Codex**（`~/.codex/skills`、`~/.codex/plugins/**/skills`）、**通用 `.agents` 共享技能**（`~/.agents/skills`）与 **Claude Code**（`~/.claude/skills`）。
  - 在「**技能 → 本机软件技能自动搜索**」、右侧智能体「**软件技能**」浮窗以及输入框 **`/` 或 `$` 自动补全** 中均可按软件筛选、中英文实时搜索、预览正文、**一键挂载到当前对话**，或**一键导入并同步至项目 `.agents/skills/`**。

### 三、全流程科研工作台（完整复刻 Rho 布局与示例研究包）
- **一键加载 12 文件完整示例研究包**：内置 `sample_cohort_v1.csv` / `v2.csv`、`01_eda_stats.R`、`02_subgroup.py`、`03_builtin_js_demo.js`、SVG 示范图、交互 HTML 报告以及含真实修订痕迹与 Word 批注的 `draft_review.docx`，开箱即练。
- **32 层递归研究分支与 SHA-256 交接审阅**：支持从任意消息派生子分支、冻结父级上下文 SHA-256 快照、向父级收件箱提交成果与文件、过期自动校验与回收站恢复。
- **纯 JS 原生 DOCX 修订审阅与版本回滚**：完全脱离外部库解析与写回 `.docx`（纯 JS RFC 1951 ZIP + OOXML 引擎，100% 兼容 Zotero 11 `Cu.Sandbox`），支持逐条或批量接受/拒绝 `<w:ins>` / `<w:del>` 修订、点击任意段落添加 Word 批注、内嵌表格预览及 SHA-256 快照回滚。
- **数据表格 Diff、四合一统计检验与多单元交互笔记本**：
  - CSV/TSV 分页浏览、列排序、内联单元格编辑、两表单元格级 Diff、列统计画像、Pearson 相关性、**Welch t 检验 / Mann-Whitney U 检验 / 一元线性回归 / 2×2 卡方检验**。
  - **多单元持久化笔记本**：内置零依赖 JS 统计引擎（离线立即可跑），同时自动扫描本机 **R (`Rscript`)、Python、Conda、pyenv、uv**（自动跳过 WindowsApps 0 字节假壳），自动捕获 R/Python 绘图至 `figures/`；任意对话或文档中的 `JS / R / Python` 代码块均可一键 **「▶ 送入笔记本运行」**。
- **终稿写作、图片区域批注、工作 DAG 图谱与可复现证据包 ZIP**：
  - 3 秒磁盘三路自动合并同步、Zotero 原生 CSL 引用与参考文献生成、一键导出 `.docx`、幂等双向同步 Zotero 独立笔记（`#Rho研究同步`）。
  - 图片区域框选便签与多人回复线程、可缩放可筛选交互式工作 DAG 图谱，以及带 `MANIFEST.json` SHA-256 清单的一键可复现研究证据包 `.zip` 导出。

---

## 安装方法（Zotero 7–11）

1. 前往 [Releases 页面](https://github.com/lineex/Zotero-Rho-research/releases/latest) 下载最新的 **`zotero-rho-research.xpi`**。
2. 打开 Zotero 桌面端，进入 **「工具 → 插件（Plugins）」**。
3. 点击右上角齿轮图标 → **「Install Plugin From File…」**，选择刚下载的 `zotero-rho-research.xpi`。
4. 安装完成后，点击顶部工具栏 **`Rho`** 图标或使用快捷键即可开始使用。

### 常用快捷键

| 快捷键 | 作用 |
| :--- | :--- |
| `Alt + Shift + R` | 在 Zotero 标签页或独立窗口打开 **Zotero-Rho-research 工作台** |
| `Alt + Shift + S` | 在 Zotero 主界面右侧展开 / 收起 **Rho 随行研究侧栏** |
| `Alt + Shift + J` | 复制当前选中 Zotero 条目为研究 JSON (v2) |
| `Ctrl + K` | 唤出工作台全局搜索与命令面板 |
| `Ctrl + /` | 展开 / 收起右侧智能体与 32 层递归分支抽屉（支持拖动边缘调宽） |
| `Ctrl + B` | 收起 / 展开左侧项目与文件树导航栏 |
| `Ctrl + J` | 一键在工作台打开多单元交互笔记本 |
| `Ctrl + S` | 立即保存当前活跃文稿 / 代码 / 笔记 |
| `?` | 在工作台内随时打开纯中文快捷键与操作指南 |

---

## 本地构建与测试

```bash
npm install
npm run build
npm test
```

构建产物输出至 `dist/` 目录，包含：
- `dist/zotero-rho-research.xpi`（可直接安装的 Zotero 插件包）
- `dist/update.json`（含 SHA-512 校验的 Zotero 自动更新清单）
- `dist/addon/`（解压态插件目录）

测试套件（`tests/core.test.mjs`）会自动校验核心算法、纯 JS ZIP/DOCX 引擎、中英 FTL 键值一致性、SHA-512 哈希匹配，以及 **Zotero 11 `Cu.Sandbox` 沙箱全局安全审计**（确保主包零裸调用缺失全局 API、零原生 `alert/confirm/prompt`）。

---

## 开源协议

本项目基于 **AGPL-3.0-or-later** 协议开源，详见 [LICENSE](LICENSE)。
