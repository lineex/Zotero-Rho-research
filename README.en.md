<p align="center">
  <img src="addon/content/icons/icon.svg" width="92" alt="Zotero-Rho-research Logo" />
</p>

<h1 align="center">Zotero-Rho-research</h1>

<p align="center">
  <a href="README.md">简体中文</a> &nbsp;|&nbsp; <strong>English</strong>
</p>

<p align="center">
  <strong>Zero-Dependency, Native, Bilingual (Chinese / English) Research Workbench Plugin for Zotero 7–11</strong><br />
  Hierarchical <code>Rho-research</code> Collection Tree · Direct Script Execution &amp; Output Anatomy · Interactive Figure Crop-to-AI · Native Antigravity (<code>agy</code>) &amp; Codex Integration
</p>

<p align="center">
  <a href="https://github.com/lineex/Zotero-Rho-research/releases/latest">
    <img src="https://img.shields.io/badge/version-v3.3.0-5046c8?style=flat-square" alt="Version v3.3.0" />
  </a>
  <img src="https://img.shields.io/badge/Zotero-7%20--%2011-168361?style=flat-square" alt="Zotero 7-11" />
  <img src="https://img.shields.io/badge/architecture-Single%20XPI%20Zero--Dep-2558b8?style=flat-square" alt="Zero Dependency" />
  <img src="https://img.shields.io/badge/UI-English%20%2F%20%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-a96210?style=flat-square" alt="Bilingual UI" />
  <img src="https://img.shields.io/badge/license-AGPL--3.0--or--later-676a79?style=flat-square" alt="AGPL-3.0" />
</p>

---

## Overview

**Zotero-Rho-research** is a **single-file `.xpi`, zero-dependency native research workbench** running entirely inside Zotero 7–11. No external servers, ports, or background daemons are required—install the `.xpi` and all core research workflows work 100% offline.

It unifies **Zotero library & PDF full-text inspection, hierarchical project/branch collection trees, local R/Python/JS code execution, granular table & figure inspection, native Word (`.docx`) tracked-changes review, CSL manuscript authoring, reproducible evidence ZIP export, and multi-engine AI agents** inside one cohesive Zotero workspace.

---

## Visual Tour

### 1. `Rho-research` Collection Tree & Three-Pane Zotero Library
Automatically mirrors every research project, main branch, and recursive child branch into a structured **`Rho-research` → Project → Main Branch → Sub-branch** Zotero collection hierarchy, alongside direct full-text PDF search (`Zotero.Fulltext` + `Zotero.PDFWorker`) and one-click `[@citeKey]` / CSL insertion.

![Rho-research Collection Tree and Zotero Library](docs/screenshots/rho-collection-tree.png)

### 2. Direct Script Execution → Captured Plots & Result Tables → One-Click AI Interpretation
Run `.R`, `.py`, or `.js` files directly from the Studio editor (`▶ Run Script` / `Ctrl+Enter`) to capture newly generated figures, CSV/HTML result tables, and DataFrame shapes inline—then click **`✨ Ask AI to Interpret`** to pin the run into the Agent context basket with a ready-to-send prompt.

![Direct Script Execution and AI Context Basket](docs/screenshots/script-run-to-ai.png)

### 3. Column Anatomy, Row-Level Cohort Deviation & Offline Literature Matrix
Click any column chip to inspect Mean ± SD, Median (IQR), and extreme sample IDs; click any row to inspect every cell alongside its cohort deviation (`±SD` / share). Supports cell-level CSV Diff and offline heuristic extraction for literature comparison matrices.

![Table Column Anatomy and Row Correspondence Inspector](docs/screenshots/table-col-row-inspector.png)

### 4. Drag-to-Crop Figure Magnifier & Region-Specific AI Analysis
Drag a box over any part of an R/Python PNG or SVG figure (dense subplot, survival curve tail, p-value badge, or outlier cluster) to inspect a real-time cropped magnifier preview, attach review threads, or ask AI about that exact region.

![Figure Region Crop Magnifier and AI Analysis](docs/screenshots/figure-crop-magnifier.png)

### 5. Split-Pane Academic Writing, Grouped Box Plots & 5 Light/Dark Themes
Choose from 5 high-contrast themes (Ink, Sage, Warm Paper, Graphite, Obsidian) in System / Light / Dark modes, with an academic Markdown toolbar, clickable TOC outline, citation integrity audit, and interactive grouped box plots & regression lines.

![Dark Split Studio and Grouped Box Plot](docs/screenshots/dark-split-studio-boxplot.png)

---

## Key Capabilities

### 1. Hierarchical `Rho-research` Collection Tree & Deep Zotero Integration
- **Automatic Collection Hierarchy**:
  ```text
  📁 Rho-research (customizable root name & auto-sync toggle in Preferences)
    ├── 📁 Project A (one collection per research project)
    │     ├── 📁 Main Branch M10 ...
    │     │     ├── 📁 Sub-branch B10-01 ...
    │     │     └── 📁 Sub-branch B10-02 ...
    │     └── 📁 Main Branch M60 ...
    └── 📁 Project B
  ```
  - Renaming projects or branches updates their bound Zotero collection in place (zero duplicate folders; deleting/trashing never removes your Zotero items).
  - **Bidirectional awareness**: dragging papers into any folder under `Rho-research` in Zotero automatically links them to the matching project and updates the main library status column.
- **Native Zotero UI Integration**: custom **"Rho Project"** column in the main item list, dockable **Copilot Sidebar (`Alt+Shift+S`)**, PDF Reader selection `ρ` clip button & one-click annotation harvest, live topbar focus pill, and `Zotero.Notifier` auto-refresh.

### 2. Code Execution, Output Capture & Selective Result Inspection
- **Four Execution Paths**:
  1. **Direct Script Runner**: click **`▶ Run Script`** (`Ctrl+Enter`) inside any `.R`, `.py`, or `.js` file with a persistent inline output drawer;
  2. **Multi-Cell Notebook (`Ctrl+J`)**: mix zero-dependency built-in JS stats with auto-detected local **R (`Rscript`), Python, Conda, pyenv, or uv**;
  3. **Executable Markdown Code Blocks**: click **`▶ Run in Notebook`** on any `JS / R / Python` block in notes or agent replies;
  4. **Confined UTF-8 Project Shell**: run arbitrary commands inside the project directory.
- **Rich Output Capture**: automatically captures R `grDevices::png` plots, Python `matplotlib`/`seaborn` figures (even without `plt.show()`), newly generated `.csv` / `.tsv` / `.html` / `.docx` result files, and R `data.frame` / pandas `DataFrame` dimensions & column lists.
- **Granular Inspection ("What Does Each Part Correspond To?")**:
  - **Tables**: clickable Column Anatomy card + Row-by-Cell Cohort Deviation card + cell-level CSV Diff + built-in **Welch t-test, Mann-Whitney U, Linear Regression, and 2×2 Chi-Square** tests;
  - **Interactive SVG Charts**: click any point or box to inspect its exact source row, regression residual, or group quartiles/IQR;
  - **Static Figures**: drag-to-box region selection with live cropped magnifier preview and threaded annotations.

### 3. Multi-Engine AI Agents & Local Multi-App `SKILL.md` Discovery
- **Unified AI Analysis Context Basket**: click **`✨ Ask AI`** on any script run, notebook cell, table column/row/Diff, chart point, or cropped figure region to pin multiple focused slices (with disk file paths) right above the Agent composer.
- **Five Switchable Agent Modes**:
  - **Antigravity (`agy`)**: auto-detects local `agy` binary with `auto` / `accept-edits` / `plan` modes, `--add-dir` workspace access, and live streaming;
  - **OpenAI Codex (`codex`)**: prefers native `codex.exe` with `--skip-git-repo-check`, `workspace-write / read-only` sandbox, lossless UTF-8 `stdin`, and clean `-o` output;
  - **Streaming AI API + Tools**: connect OpenAI, DeepSeek, Gemini, Ollama, or any OpenAI-compatible endpoint with workspace read/write/stats tools;
  - **Other Local CLIs**: supports Claude Code & Gemini CLI;
  - **Zero-Network Offline Commands**: `/help`, `/analyze` (synthesizes all pinned context items offline), `/stat`, `/diff`, `/extract`, `/audit`, `/cite`, `/skills`, `/code`.
- **Automatic Local `SKILL.md` Discovery**: scans local Antigravity, Codex, shared `.agents`, and Claude Code skill directories with real-time search, `/` and `$` autocomplete, one-click chat mounting, and `.agents/skills/` project import.

### 4. Recursive Branches, Native DOCX QA, Academic Writing & Reproducible Evidence
- **32-Level Recursive Research Branches**: fork from any message with frozen SHA-256 parent context snapshots and parent-inbox handoffs with staleness checks.
- **Pure-JS Native DOCX Revision Review**: inspect and accept/reject `<w:ins>` / `<w:del>` tracked changes, add Word comments, view embedded tables, and roll back SHA-256 snapshots without external dependencies.
- **Manuscript & Reproducible Evidence ZIP**: native Zotero CSL citations & bibliographies, 3-second three-way disk sync, citation completeness audit, idempotent Zotero note sync, `.docx` export, and SHA-256 `MANIFEST.json` evidence ZIP export.
- **Categorized Settings & Instant Bilingual UI**: compact 3-group **Settings & Tools** popover with instant live **`简体中文 / English`** switching (no Zotero restart needed).

---

## Installation (Zotero 7–11)

1. Download the latest **`zotero-rho-research.xpi`** from [Releases](https://github.com/lineex/Zotero-Rho-research/releases/latest).
2. Open Zotero and go to **Tools → Plugins**.
3. Click the top-right gear icon → **Install Plugin From File…**, then select `zotero-rho-research.xpi`.
4. Click the **`Rho`** toolbar button or press `Alt + Shift + R` to open the workbench (includes a 12-file sample research pack ready to explore).

### Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Alt + Shift + R` | Open Zotero-Rho-research Workbench (tab or standalone window) |
| `Alt + Shift + S` | Toggle docked Zotero Copilot Sidebar |
| `Alt + Shift + J` | Copy selected Zotero items as Research JSON (v2) |
| `Ctrl + K` | Open Global Search & Command Palette |
| `Ctrl + /` | Toggle Agent & Recursive Branch Drawer |
| `Ctrl + B` | Toggle Left Project & File Navigation Sidebar |
| `Ctrl + J` | Open Multi-Cell Interactive Notebook |
| `Ctrl + Enter` | Run active script/notebook cell or send Agent message |
| `Ctrl + S` | Save active file, manuscript, or note |
| `?` | Open Shortcuts & Feature Guide |

---

## Build & Test Locally

```bash
npm install
npm run build
npm test
```

Artifacts are written to `dist/` (`zotero-rho-research.xpi`, `update.json`, `addon/`). The test suite (`tests/core.test.mjs`) verifies statistical and diff routines, the pure-JS ZIP/DOCX engine, `en-US` / `zh-CN` FTL key parity, SHA-512 integrity, and Zotero 11 `Cu.Sandbox` global safety.

---

## License

Licensed under **AGPL-3.0-or-later**. See [LICENSE](LICENSE) for details.
