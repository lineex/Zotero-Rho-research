<p align="center">
  <img src="addon/content/icons/icon.svg" width="92" alt="Zotero-Rho-research 图标" />
</p>

<h1 align="center">Zotero-Rho-research</h1>

<p align="center">
  <strong>简体中文</strong> &nbsp;|&nbsp; <a href="README.en.md">English</a>
</p>

<p align="center">
  <strong>零依赖、纯原生、中英双语 Zotero 7–11 一体化科研工作台插件</strong><br />
  <code>Rho-research</code> 多级分类树自动管理 · 代码运行与结果解剖 · 图表局部放大联动 AI · 直连 Antigravity (<code>agy</code>) 与 Codex 智能体
</p>

<p align="center">
  <a href="https://github.com/lineex/Zotero-Rho-research/releases/latest">
    <img src="https://img.shields.io/badge/版本-v3.3.0-5046c8?style=flat-square" alt="版本 v3.3.0" />
  </a>
  <img src="https://img.shields.io/badge/Zotero-7%20--%2011-168361?style=flat-square" alt="支持 Zotero 7-11" />
  <img src="https://img.shields.io/badge/架构-单文件%20XPI%20零外部依赖-2558b8?style=flat-square" alt="零外部依赖" />
  <img src="https://img.shields.io/badge/界面-简体中文%20%2F%20English-a96210?style=flat-square" alt="中英双语切换" />
  <img src="https://img.shields.io/badge/协议-AGPL--3.0--or--later-676a79?style=flat-square" alt="AGPL-3.0" />
</p>

---

## 简介

**Zotero-Rho-research** 是一款完全运行在 Zotero 7–11 进程内的**单文件 `.xpi` 零依赖原生科研工作台插件**——无需额外启动后端服务、无需配置端口，安装即用，所有核心科研能力均可 100% 离线工作。

它将**文献管理、多级研究目录、代码执行与统计分析、图表局部解剖、Word 修订审阅、学术写作与多引擎 AI 智能体**整合在同一工作空间内，帮助研究者在 Zotero 中完成从选题、读文献、跑代码、看图表、写文稿到导出可复现证据包的完整闭环。

---

## 界面预览

### 1. `Rho-research` 层级分类树 & 三栏 Zotero 文库直查
自动在 Zotero 中建立并维护 **`Rho-research` → 研究项目 → 主支 → 递归子分支** 层级分类树；工作台内可直接浏览全部分类、实时解析 PDF 全文并高亮检索关键词，一键插入 `[@citeKey]`、CSL 引文或参考文献表。

![Rho-research 层级分类树与 Zotero 文库](docs/screenshots/rho-collection-tree.png)

### 2. 代码脚本一键执行 → 捕获图表/结果表 → 一键送 AI 解读
打开 `.R` / `.py` / `.js` 文件直接点击 **`▶ 运行脚本`**（或 `Ctrl+Enter`），自动捕获新生成的图表、CSV/HTML 结果表与 DataFrame 维度列名，点击 **`✨ AI 解读本次结果`** 即可挂载至右侧智能体上下文篮子并预填提示词。

![脚本直接运行并联动 AI 解读](docs/screenshots/script-run-to-ai.png)

### 3. 数据表格列解剖 + 单行逐列偏离对应 + 离线对比矩阵
点击表格任意列标签可高亮并解剖均值 ± SD、中位数（IQR）与极值样本；点击任意数据行可逐列展示相对全队列的偏离度（`±SD` / 占比），一键送交 AI 分析；支持 CSV 单元格级 Diff 及文献对比矩阵离线自动提取。

![表格列解剖与单行逐列偏离分析](docs/screenshots/table-col-row-inspector.png)

### 4. 结果图拖拽框选局部放大 + 区域批注 + AI 精读
针对 R / Python / 交互图表生成的 PNG / SVG / JPG 结果图，直接鼠标拖拽框选关注的局部区域（如异常点簇、生存曲线尾段、p 值标注），右侧实时呈现裁切放大视图，并可一键让 AI 精准解读该局部区域。

![图片拖拽框选局部放大与 AI 解读](docs/screenshots/figure-crop-magnifier.png)

### 5. 分栏学术写作、分组箱线图与 5 套深浅主题
内置墨靛、鼠尾草绿、暖纸、石墨灰、黑曜石 5 套科研配色（支持系统/浅色/深色），提供 Markdown 学术排版栏、章节大纲（TOC）、引用完整性核查、原生 `.docx` 修订审阅以及分组箱线图与线性回归拟合。

![深色分栏写作与分组箱线图](docs/screenshots/dark-split-studio-boxplot.png)

---

## 核心功能一览

### 一、`Rho-research` 多级分类树管理与 Zotero 深度原生协同
- **自动多级目录映射**：
  ```text
  📁 Rho-research（总目录，可在首选项自定义名称与自动同步开关）
    ├── 📁 研究项目 A（每个项目对应一个大分类）
    │     ├── 📁 主支 M10 ...（主支对应项目下子分类）
    │     │     ├── 📁 分支 B10-01 ...（递归子分支自动嵌套）
    │     │     └── 📁 分支 B10-02 ...
    │     └── 📁 主支 M60 ...
    └── 📁 研究项目 B
  ```
  - 新建/重命名项目或分支时原地更新对应 Zotero 分类（绝不产生重复分类，删除/回收分支时绝不删除用户文献）；
  - **双向感知**：在 Zotero 中将文献拖入 `Rho-research / <项目> / <分支>` 下任意目录，插件内立即同步可见，支持在概览、侧栏与研究工作树一键跳转定位。
- **Zotero 主界面深度集成**：主文献表「Rho 研究项目」状态列、右侧可停靠 **随行研究侧栏（`Alt+Shift+S`）**、PDF 阅读器划词 `ρ` 剪藏按钮与批注栏一键收录、顶栏实时焦点联动胶囊，以及 `Zotero.Notifier` 自动刷新。

### 二、代码执行、结果展示与图表/表格局部解剖
- **4 种代码执行入口**：
  1. **脚本文件直接运行**：打开项目中的 `.R`、`.py`、`.js` 脚本点击 **`▶ 运行脚本`**（`Ctrl+Enter`），下方内联结果区实时展示输出、变量、图表与新生成文件（切换标签不丢失）；
  2. **多单元交互笔记本（`Ctrl+J`）**：支持内置零依赖 JS 统计引擎与本机自动探测的 **R (`Rscript`) / Python / Conda / pyenv / uv** 混排运行；
  3. **可执行代码块**：对话或文档中任意 `JS / R / Python` 代码块均可一键 **`▶ 送入笔记本运行`**；
  4. **项目 UTF-8 命令行终端**：锁定项目目录执行任意本地命令。
- **全类型结果自动捕获**：自动捕获 R `grDevices::png` 绘图与 Python `matplotlib`/`seaborn` 图像（无需手动 `plt.show()`）、新生成的 `.csv` / `.tsv` / `.html` / `.docx` 结果文件，以及 R `data.frame` / Python `DataFrame` 的行列维度与列名。
- **点哪看哪 · 精确对应**：
  - **表格**：列解剖（均值 ± SD、IQR、极值样本 ID、分类占比）+ 单行逐列相对全队列偏离度卡片 + 两表单元格级 Diff + Welch t / Mann-Whitney U / 线性回归 / 2×2 卡方四合一统计检验；
  - **交互图表**：点击散点或箱线图箱体，实时展示对应样本完整字段、回归预测残差 Δ 或组内四分位数；
  - **静态结果图**：拖拽框选任意区域即刻生成**局部裁切放大预览**与审阅批注线程。

### 三、多引擎 AI 智能体与多软件 `SKILL.md` 技能自动搜索
- **统一 AI 分析焦点上下文篮子**：在脚本结果、笔记本、表格列/行/Diff、交互图表点位或图片框选局部点击 **`✨ AI 解读`**，自动将该精确切片与本地文件路径固定到右侧智能体输入框上方（支持多焦点组合叠加），并预填针对性提问。
- **5 种分析模式自由切换**：
  - **Antigravity (`agy`)**：自动寻路 `~/.gemini/bin/agy.exe`，支持 `auto` / `accept-edits` / `plan` 模式、多目录 `--add-dir` 与实时流式输出，可直接读取项目脚本、CSV 与图像文件；
  - **OpenAI Codex (`codex`)**：自动优先探测原生 `codex.exe`，内置 `--skip-git-repo-check`、`workspace-write / read-only` 沙箱、无损 UTF-8 `stdin` 与 `-o` 净回复捕获；
  - **AI API + 工作区工具**：支持 OpenAI / DeepSeek / Gemini / Ollama 等兼容接口流式对话与自动工具调用；
  - **其他本机 CLI**：兼容 Claude Code / Gemini CLI；
  - **零网络离线科研指令**：内置 `/help`、`/analyze`（离线汇总已挂载分析焦点）、`/stat`、`/diff`、`/extract`、`/audit`、`/cite`、`/skills`、`/code`。
- **本机多软件 `SKILL.md` 自动发现**：自动扫描本机 Antigravity、Codex、通用 `.agents` 与 Claude Code 技能库，支持在「技能」页、智能体浮窗及输入框 `/` / `$` 补全中跨软件检索、预览、一键挂载或导入至项目 `.agents/skills/`。

### 四、递归分支、DOCX 修订审阅、学术写作与证据包
- **32 层递归研究分支**：支持从任意消息派生子分支、冻结父级 SHA-256 上下文快照、向父级收件箱交回成果与文件并自动校验过期状态。
- **纯 JS 原生 DOCX 审阅**：零外部依赖解析与回写 `.docx`，支持逐条或批量接受/拒绝修订痕迹、段落添加 Word 批注、内嵌表格预览及 SHA-256 历史快照回滚。
- **学术终稿与文献矩阵**：Zotero 原生 CSL 引用与参考文献生成、3 秒磁盘三路合并同步、引用完整性核查、幂等双向同步 Zotero 独立笔记（`#Rho研究同步`）、一键导出 `.docx` 与带 `MANIFEST.json` 哈希清单的可复现证据包 `.zip`。
- **中英文实时切换与极简分类设置**：左下角「设置与工具」精简为 3 大分类，支持一键无刷新切换 **`简体中文 / English`** 及 5 套主题配色。

---

## 安装指南（Zotero 7–11）

1. 前往 [Releases 页面](https://github.com/lineex/Zotero-Rho-research/releases/latest) 下载最新的 **`zotero-rho-research.xpi`**。
2. 打开 Zotero，进入 **「工具 → 插件（Plugins）」**。
3. 点击右上角齿轮图标 → **「Install Plugin From File…」**，选择下载的 `zotero-rho-research.xpi`。
4. 点击顶部工具栏 **`Rho`** 按钮或按 `Alt + Shift + R` 打开工作台（内置 12 文件完整示例研究包，安装后可立即体验全流程）。

### 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `Alt + Shift + R` | 打开 Zotero-Rho-research 工作台（标签页或独立窗口） |
| `Alt + Shift + S` | 展开 / 收起 Zotero 主界面右侧随行研究侧栏 |
| `Alt + Shift + J` | 复制当前选中 Zotero 文献为研究 JSON (v2) |
| `Ctrl + K` | 打开全局搜索与命令面板 |
| `Ctrl + /` | 展开 / 收起右侧智能体与递归分支面板 |
| `Ctrl + B` | 展开 / 收起左侧项目与文件树导航栏 |
| `Ctrl + J` | 一键打开多单元交互笔记本 |
| `Ctrl + Enter` | 运行当前脚本/单元格，或发送智能体消息 |
| `Ctrl + S` | 立即保存当前活跃文件/文稿/笔记 |
| `?` | 打开快捷键与操作指南 |

---

## 本地构建与测试

```bash
npm install
npm run build
npm test
```

产物输出在 `dist/` 目录（`zotero-rho-research.xpi`、`update.json`、`addon/`）。内置测试套件 `tests/core.test.mjs` 会自动验证统计与 Diff 算法、纯 JS ZIP/DOCX 引擎、中英 FTL 词条键值一致、SHA-512 校验和以及 Zotero 11 `Cu.Sandbox` 全局安全合规。

---

## 开源协议

基于 **AGPL-3.0-or-later** 协议开源，详见 [LICENSE](LICENSE)。
