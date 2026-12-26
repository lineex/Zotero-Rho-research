import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import {
  addDocxComment,
  applyDocxRevisionDecision,
  BRANCH_LIMITS,
  buildCitationKey,
  buildEvidenceManifest,
  buildFallbackBibTeX,
  buildMatrixCSV,
  buildMatrixMarkdown,
  buildResearchContextPrompt,
  buildTimestampSlug,
  buildWorkGraph,
  chiSquare2x2,
  computeCorrelationMatrix,
  crc32,
  createDocxFromMarkdown,
  createParentContextSnapshot,
  createSampleTrackedDocx,
  diffTables,
  evaluateHandoffStaleness,
  extractBearerToken,
  extractYear,
  flattenBranchTree,
  formatClipMarkdown,
  formatMarkdownCard,
  formatResearchBundle,
  getBranchAncestors,
  inflateRawPure,
  inspectDocx,
  isLoopbackOrigin,
  linearRegression,
  mannWhitneyU,
  MCP_TOOL_DEFINITIONS,
  mcpError,
  mcpSuccess,
  mcpToolResult,
  mergeBibTeXEntries,
  mergeTextThreeWay,
  normalizeApiBaseURL,
  normalizeServiceURL,
  parseDelimitedTable,
  parseExtraIdentifiers,
  profileTable,
  readZip,
  safeEqualToken,
  sanitizeFileSegment,
  sha256Hex,
  sha256HexSync,
  stripHtmlToText,
  truncateUtf8,
  utf8ByteLength,
  validateProjectRelativePath,
  welchTTest,
  writeZip,
  yamlEscape,
} from "../dist/core-test-bundle.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("identifiers, security checks, path confinement, and SHA-256", async () => {
  assert.equal(normalizeServiceURL(" http://127.0.0.1:57881/#a "), "http://127.0.0.1:57881/");
  assert.equal(normalizeApiBaseURL("https://api.openai.com/v1///"), "https://api.openai.com/v1");
  assert.throws(() => normalizeServiceURL("javascript:alert(1)"));

  assert.equal(isLoopbackOrigin("http://127.0.0.1:23119"), true);
  assert.equal(isLoopbackOrigin("https://evil.example"), false);
  assert.equal(safeEqualToken("abc", "abc"), true);
  assert.equal(safeEqualToken("abc", "abd"), false);
  assert.equal(extractBearerToken("Bearer tok1", undefined), "tok1");

  assert.equal(validateProjectRelativePath("analysis\\model.R"), "analysis/model.R");
  assert.throws(() => validateProjectRelativePath("../secret.txt"));
  assert.throws(() => validateProjectRelativePath("C:\\Windows\\win.ini"));
  assert.throws(() => validateProjectRelativePath(".git/config"));

  const ids = parseExtraIdentifiers("PMID: 123456\nPMCID: pmc999\narXiv: 2501.0001\nCitation Key: custom25\nDOI: 10.1000/xyz.");
  assert.deepEqual(ids, { PMID: "123456", PMCID: "PMC999", arXiv: "2501.0001", citationKey: "custom25", DOI: "10.1000/xyz" });

  assert.equal(extractYear("2025-07-01"), "2025");
  assert.equal(
    buildCitationKey({ key: "ABCD1234", creators: [{ creatorType: "author", lastName: "García" }], date: "2024", title: "The Sepsis Trial" }, "authorYearTitle"),
    "garcia2024sepsis",
  );
  assert.equal(stripHtmlToText("<p>A &amp; B<br/>C</p>"), "A & B\nC");
  assert.equal(yamlEscape('a "b"'), '"a \\"b\\""');
  assert.equal(sanitizeFileSegment("a:b/c*d"), "a-b-c-d");
  assert.match(buildTimestampSlug(new Date(2026, 11, 25, 14, 1, 2)), /^20261225-140102$/);

  const hash = await sha256Hex("hello");
  assert.equal(hash, "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
  assert.equal(sha256HexSync(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256HexSync("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(
    sha256HexSync("中文 SHA-256 校验测试".repeat(20)),
    crypto.createHash("sha256").update("中文 SHA-256 校验测试".repeat(20)).digest("hex"),
  );
  assert.ok(utf8ByteLength(truncateUtf8("中".repeat(100), 30)) <= 30);
});

test("exporters: Markdown card, JSON v2 bundle, BibTeX merge, clips, matrix, manifest, MCP", () => {
  const sample = {
    id: 1, key: "K9X2M4P1", citationKey: "chen2025", libraryID: 1, libraryType: "user",
    itemType: "journalArticle", title: "Trial in {ICU}", shortTitle: "",
    creators: [{ creatorType: "author", firstName: "Wei", lastName: "Chen" }],
    date: "2025", year: "2025", publicationTitle: "ICM", journalAbbreviation: "",
    volume: "51", issue: "1", pages: "1-9", publisher: "", DOI: "10.1007/x",
    PMID: "40001", PMCID: "PMC100", arXiv: "", ISBN: "", ISSN: "", url: "",
    language: "en", abstractNote: "Summary.", extra: "", tags: ["icu"],
    collections: [{ id: 1, key: "C1", name: "Core", path: "Core" }],
    isNote: false, isAttachment: false,
  };
  const md = formatMarkdownCard(sample, { includeFrontmatter: true });
  assert.match(md, /zoteroKey: "K9X2M4P1"/);
  const bundle = formatResearchBundle([sample], { pluginVersion: "1.0.0" });
  assert.equal(bundle.plugin, "Zotero-Rho-research");
  assert.equal(bundle.schemaVersion, 2);

  const bib = buildFallbackBibTeX([sample]);
  assert.match(bib, /@article\{chen2025,/);
  const merged = mergeBibTeXEntries("@article{chen2025,\n  title = {Old}\n}", bib);
  assert.doesNotMatch(merged, /Old/);
  assert.match(merged, /Trial in \\\{ICU\\\}/);

  const clip = formatClipMarkdown({ citationKey: "chen2025", attachmentKey: "ATT1", annotationKey: "ANN1", pageLabel: "3", text: "Key quote" });
  assert.match(clip, /zotero:\/\/open-pdf\/library\/items\/ATT1\?page=3&annotation=ANN1/);
  assert.match(buildMatrixCSV(["A", "B"], [["1,2", '"x"']]), /"1,2","""x"""/);
  assert.match(buildMatrixMarkdown(["A", "B"], [["x|y", "z"]]), /x\\\|y/);

  const manifest = buildEvidenceManifest({ projectName: "P", pluginVersion: "1.0.0", files: [{ path: "a.md", bytes: 10, sha256: "abc", kind: "notes" }] });
  assert.equal(manifest.totalBytes, 10);
  assert.equal(MCP_TOOL_DEFINITIONS.length, 3);
  assert.equal(mcpSuccess("1", {}).jsonrpc, "2.0");
  assert.equal(mcpError("1", -1, "err").error.code, -1);
  assert.equal(mcpToolResult({ ok: true }).isError, false);
});

test("32-level recursive branches, SHA-256 snapshots, and handoff staleness", async () => {
  const mkBranch = (id, parentId, title, extra = {}) => ({
    id, parentId, title, goal: "", status: "active", summary: "", handoffNote: "",
    snapshots: [], activeSnapshotId: null, handoffs: [], messages: [],
    createdAt: "2026-12-25T00:00:00Z", updatedAt: "2026-12-25T00:00:00Z", ...extra,
  });
  const root = mkBranch("b0", null, "Root", {
    messages: [
      { id: "m1", role: "user", content: "Question 1", itemKeys: [], createdAt: "2026-12-25T00:01:00Z" },
      { id: "m2", role: "assistant", content: "Answer 1", itemKeys: [], createdAt: "2026-12-25T00:02:00Z" },
    ],
  });
  const child = mkBranch("b1", "b0", "Child", {
    messages: [{ id: "cm1", role: "note", content: "Finding", itemKeys: [], createdAt: "2026-12-25T00:03:00Z" }],
  });
  const grand = mkBranch("b2", "b1", "Grand");
  const trashed = mkBranch("b3", "b0", "Trashed", { status: "trashed" });

  const flat = flattenBranchTree([root, child, grand, trashed]);
  assert.deepEqual(flat.map((f) => [f.branch.id, f.depth]), [["b0", 0], ["b1", 1], ["b2", 2]]);
  assert.deepEqual(getBranchAncestors([root, child, grand], "b2").map((b) => b.id), ["b0", "b1"]);

  const snap = await createParentContextSnapshot({
    id: "snap1", projectName: "ICU Study", researchQuestion: "Does X reduce mortality?",
    ancestors: [], parentBranch: root, sourceMessageId: "m1",
  });
  assert.ok(snap.bytes <= BRANCH_LIMITS.maxSnapshotBytes);
  assert.match(snap.sha256, /^[0-9a-f]{64}$/);
  assert.match(snap.content, /Question 1/);
  assert.doesNotMatch(snap.content, /Answer 1/);

  const handoff = {
    id: "ho1", fromBranchId: "b1", fromBranchTitle: "Child", toBranchId: "b0",
    sourceMessageId: "cm1", childMessageCountAtSubmit: 1, summary: "Done",
    files: [{ path: "results.csv", bytes: 42, sha256: "aaa" }],
    decision: "pending", reviewComment: "", submittedAt: "2026-12-25T00:04:00Z",
  };
  assert.equal(evaluateHandoffStaleness(handoff, child, [{ path: "results.csv", exists: true, bytes: 42, sha256: "aaa" }]).stale, false);
  const staleRes = evaluateHandoffStaleness(handoff, { ...child, messages: [...child.messages, { id: "cm2", role: "note", content: "New", itemKeys: [], createdAt: "" }] }, [{ path: "results.csv", exists: true, bytes: 42, sha256: "bbb" }]);
  assert.equal(staleRes.stale, true);
  assert.equal(staleRes.reasons.length, 2);

  const prompt = buildResearchContextPrompt({
    projectName: "ICU Study", activeSnapshot: snap, branch: child,
    skills: [{ name: "Audit", content: "Check bias." }],
    selectedDataRows: [{ group: "treated", lactate: "2.1" }],
  });
  assert.match(prompt, /Active Project Skills/);
  assert.match(prompt, /Selected data rows/);
});

test("CSV parser, statistical profile, Welch t-test, correlation, and table diff", () => {
  const csvA = 'id,group,val\n1,"A,1",10\n2,A,12\n3,B,20\n4,B,22\n';
  const csvB = 'id,group,val,extra\n1,"A,1",10,x\n2,A,15,y\n4,B,22,z\n5,C,30,w\n';
  const tA = parseDelimitedTable(csvA);
  const tB = parseDelimitedTable(csvB);
  assert.equal(tA.rows[0][1], "A,1");

  const prof = profileTable(tA);
  const valProf = prof.find((p) => p.name === "val");
  assert.equal(valProf.type, "number");
  assert.equal(valProf.mean, 16);
  assert.equal(valProf.median, 16);

  const cor = computeCorrelationMatrix(tA);
  assert.equal(cor.columns.length, 2);
  assert.ok(cor.matrix[0][1] > 0.9);

  const tt = welchTTest([10, 11, 12, 10, 11], [20, 21, 22, 20, 21]);
  assert.ok(tt.meanDiff < -9);
  assert.ok(tt.pApprox < 0.001);

  const mw = mannWhitneyU([1, 2, 3, 4, 5], [10, 11, 12, 13, 14]);
  assert.equal(mw.uStat, 0);
  assert.ok(mw.pApprox < 0.02);

  const chi = chiSquare2x2(18, 2, 3, 17);
  assert.equal(chi.total, 40);
  assert.ok(chi.chi2 > 15);
  assert.ok(chi.pApprox < 0.001);
  assert.ok(chi.oddsRatio > 40);

  const lm = linearRegression([1, 2, 3, 4, 5], [3, 5, 7, 9, 11]);
  assert.equal(lm.slope, 2);
  assert.equal(lm.intercept, 1);
  assert.equal(lm.r2, 1);

  const diff = diffTables(tA, tB, 0);
  assert.deepEqual(diff.addedColumns, ["extra"]);
  assert.equal(diff.addedRows.length, 1);
  assert.equal(diff.removedRows.length, 1);
  assert.equal(diff.changedCells.length, 1);
  assert.equal(diff.changedCells[0].before, "12");
  assert.equal(diff.changedCells[0].after, "15");
});

test("zero-dependency ZIP engine & pure-JS DOCX revision QA + comment round-trip", async () => {
  const enc = new TextEncoder();
  const payload = "Hello Zotero-Rho-research! ".repeat(50);
  assert.ok(crc32(enc.encode("123456789")) === 0xcbf43926);

  const zipBytes = await writeZip(new Map([
    ["hello.txt", enc.encode(payload)],
    ["中文/note.md", enc.encode("# 标题\n内容")],
  ]));
  const unpacked = await readZip(zipBytes);
  assert.equal(new TextDecoder().decode(unpacked.get("hello.txt")), payload);
  assert.equal(new TextDecoder().decode(unpacked.get("中文/note.md")), "# 标题\n内容");

  // Markdown -> DOCX round-trip
  const genDocx = await createDocxFromMarkdown("Draft", "# Title\n\nFirst paragraph.\n\n## Results\n\nSecond paragraph.");
  const genInspect = await inspectDocx(genDocx);
  assert.equal(genInspect.paragraphs.length, 4);
  assert.equal(genInspect.paragraphs[0].style, "Heading1");

  // Add Word comment to paragraph #1 and verify round-trip
  const commented = await addDocxComment(genDocx, { paragraphIndex: 1, author: "Alice", text: "Verify p-value" });
  const cInspect = await inspectDocx(commented.bytes);
  assert.equal(cInspect.comments.length, 1);
  assert.equal(cInspect.comments[0].author, "Alice");
  assert.equal(cInspect.comments[0].text, "Verify p-value");
  assert.deepEqual(cInspect.paragraphs[1].commentIds, [commented.commentId]);

  // Build synthetic DOCX with <w:ins>, <w:del>, and <w:tbl>
  const entries = await readZip(genDocx);
  const revDocXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:p><w:r><w:t>Mortality </w:t></w:r>' +
    '<w:del w:id="10" w:author="Bob" w:date="2026-12-25T00:00:00Z"><w:r><w:delText>increased</w:delText></w:r></w:del>' +
    '<w:ins w:id="11" w:author="Bob" w:date="2026-12-25T00:00:00Z"><w:r><w:t>decreased</w:t></w:r></w:ins></w:p>' +
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Arm</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>N</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
    '</w:body></w:document>';
  entries.set("word/document.xml", enc.encode(revDocXml));
  const revDocx = await writeZip(entries);

  const rInsp = await inspectDocx(revDocx);
  assert.equal(rInsp.revisions.length, 2);
  assert.equal(rInsp.tables.length, 1);
  assert.deepEqual(rInsp.tables[0][0], ["Arm", "N"]);

  // Accept all revisions -> "Mortality decreased"
  const accepted = await applyDocxRevisionDecision(revDocx, { action: "accept", all: true });
  assert.equal(accepted.modifiedCount, 2);
  const accInsp = await inspectDocx(accepted.bytes);
  assert.equal(accInsp.revisions.length, 0);
  assert.equal(accInsp.paragraphs[0].plainText, "Mortality decreased");

  // Reject all revisions -> "Mortality increased"
  const rejected = await applyDocxRevisionDecision(revDocx, { action: "reject", all: true });
  const rejInsp = await inspectDocx(rejected.bytes);
  assert.equal(rejInsp.revisions.length, 0);
  assert.equal(rejInsp.paragraphs[0].plainText, "Mortality increased");

  // Pure-JS RFC 1951 inflate verification (simulating Zotero 11 Cu.Sandbox with NO CompressionStream/DecompressionStream!)
  const dynamicPayload = "Zotero-Rho-research 临床循证研究数据与修订文本 ".repeat(120) + JSON.stringify({ a: 1, b: [1, 2, 3, 4, 5] });
  const rawDeflated = new Uint8Array(zlib.deflateRawSync(Buffer.from(dynamicPayload, "utf8")));
  const pureInflated = new TextDecoder().decode(inflateRawPure(rawDeflated));
  assert.equal(pureInflated, dynamicPayload);

  // Built-in Chinese sample tracked DOCX round-trip with CompressionStream/DecompressionStream hidden!
  const savedCS = globalThis.CompressionStream;
  const savedDS = globalThis.DecompressionStream;
  try {
    // @ts-ignore
    globalThis.CompressionStream = undefined;
    // @ts-ignore
    globalThis.DecompressionStream = undefined;
    const sampleDocx = await createSampleTrackedDocx();
    const sInsp = await inspectDocx(sampleDocx);
    assert.ok(sInsp.paragraphs.length >= 4, `Expected >=4 paragraphs, got ${sInsp.paragraphs.length}`);
    assert.equal(sInsp.tables.length, 1);
    assert.equal(sInsp.revisions.length, 4);
    assert.equal(sInsp.comments.length, 2);
    // Also verify reading a deflated ZIP with DecompressionStream absent!
    const reopened = await readZip(zipBytes);
    assert.equal(new TextDecoder().decode(reopened.get("hello.txt")), payload);
  } finally {
    globalThis.CompressionStream = savedCS;
    globalThis.DecompressionStream = savedDS;
  }
});

test("3-way text merge and Work DAG graph layout", () => {
  const base = "line1\nline2\nline3";
  const local = "line1-local\nline2\nline3";
  const disk = "line1\nline2\nline3-disk";
  const clean = mergeTextThreeWay(base, local, disk);
  assert.equal(clean.conflict, false);
  assert.equal(clean.merged, "line1-local\nline2\nline3-disk");

  const clash = mergeTextThreeWay(base, "local-1\nline2\nline3", "disk-1\nline2\nline3");
  assert.equal(clash.conflict, true);
  assert.deepEqual(clash.conflictLines, [1]);

  const graph = buildWorkGraph({
    projectName: "Sepsis Study",
    papers: [{ key: "K1", citationKey: "chen2025", title: "Trial" }],
    evidenceCount: 4,
    files: [{ path: "data.csv", kind: "table" }],
    branches: [{ id: "b0", parentId: null, title: "Root", status: "active" }],
    manuscriptTitle: "Draft",
    manuscriptStatus: "available",
  });
  assert.ok(graph.nodes.length >= 5);
  assert.ok(graph.edges.length >= 4);
});

test("built Zotero-Rho-research v3.3.0 manifest, icons, sandbox-safe bundle, zero native dialogs, SHA-512, and bilingual FTL parity", () => {
  const manifestPath = path.join(rootDir, "dist", "addon", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.name, "Zotero-Rho-research");
  assert.equal(manifest.version, "3.3.0");
  assert.equal(manifest.homepage_url, "https://github.com/lineex/Zotero-Rho-research");
  assert.equal(manifest.applications.zotero.id, "rho-zotero@yulab-smu.top");
  assert.equal(manifest.applications.zotero.strict_min_version, "7.0");
  assert.equal(manifest.applications.zotero.strict_max_version, "11.*");
  assert.match(manifest.description, /[\u4e00-\u9fa5]/, "Manifest description should be Simplified Chinese");

  for (const [size, rel] of Object.entries(manifest.icons)) {
    const iconPath = path.join(rootDir, "dist", "addon", String(rel));
    assert.ok(fs.existsSync(iconPath), `Missing icon ${size}: ${rel}`);
  }
  for (const asset of [
    "content/workspace.html",
    "content/workspace.css",
    "content/scripts/workspace.js",
    "content/scripts/zoteroRhoResearch.js",
    "content/window.xhtml",
    "content/preferences.xhtml",
    "content/rhoResearch.css",
    "content/icons/icon.svg",
    "content/icons/icon-monochrome.svg",
    "content/icons/icon-dark.svg",
  ]) {
    assert.ok(fs.existsSync(path.join(rootDir, "dist", "addon", asset)), `Missing ${asset}`);
  }

  // Zero native browser dialogs in bundled workspace UI
  const wsJs = fs.readFileSync(path.join(rootDir, "dist", "addon", "content", "scripts", "workspace.js"), "utf8");
  assert.equal(/window\.(prompt|confirm|alert)\s*\(/.test(wsJs), false, "workspace.js must not call native window.prompt/confirm/alert");

  // CRITICAL Zotero 11 Cu.Sandbox safety audit on main plugin bundle:
  // Zotero 11's plugins.js wantGlobalProperties does NOT expose CompressionStream, DecompressionStream,
  // AbortController, Event, or secure-context crypto.subtle — ensure ZERO bare unguarded usages!
  const pluginJs = fs.readFileSync(path.join(rootDir, "dist", "addon", "content", "scripts", "zoteroRhoResearch.js"), "utf8");
  assert.equal(/\bnew\s+CompressionStream\b/.test(pluginJs), false, "zoteroRhoResearch.js must not call bare new CompressionStream()");
  assert.equal(/\bnew\s+DecompressionStream\b/.test(pluginJs), false, "zoteroRhoResearch.js must not call bare new DecompressionStream()");
  assert.equal(/\bnew\s+AbortController\b/.test(pluginJs), false, "zoteroRhoResearch.js must not call bare new AbortController()");
  assert.equal(/\bnew\s+Event\s*\(/.test(pluginJs), false, "zoteroRhoResearch.js must not call bare new Event()");
  assert.equal(/crypto\.subtle\b/.test(pluginJs), false, "zoteroRhoResearch.js must not depend on crypto.subtle");
  const wsHtml = fs.readFileSync(path.join(rootDir, "dist", "addon", "content", "workspace.html"), "utf8");
  assert.match(wsHtml, /lang="zh-CN"/);
  assert.match(wsHtml, /概览/);
  assert.match(wsHtml, /工作台/);
  assert.match(wsHtml, /Zotero 文库/);
  assert.match(wsHtml, /智能体/);
  assert.equal(/__[a-zA-Z]+__/.test(wsHtml), false, "Unreplaced placeholder in workspace.html");
  assert.equal(/__[a-zA-Z]+__/.test(fs.readFileSync(path.join(rootDir, "dist", "addon", "bootstrap.js"), "utf8")), false, "Unreplaced placeholder in bootstrap.js");

  const xpiPath = path.join(rootDir, "dist", "zotero-rho-research.xpi");
  assert.ok(fs.existsSync(xpiPath), "Expected dist/zotero-rho-research.xpi");
  const actualHash = crypto.createHash("sha512").update(fs.readFileSync(xpiPath)).digest("hex");
  const update = JSON.parse(fs.readFileSync(path.join(rootDir, "dist", "update.json"), "utf8"));
  const entry = update.addons["rho-zotero@yulab-smu.top"].updates[0];
  assert.equal(entry.version, "3.3.0");
  assert.equal(entry.update_link, "https://github.com/lineex/Zotero-Rho-research/releases/download/v3.3.0/zotero-rho-research.xpi");
  assert.equal(entry.update_hash, `sha512:${actualHash}`);

  const extractKeys = (content) =>
    [...content.matchAll(/^([a-zA-Z0-9_-]+)\s*=/gm)].map((m) => m[1]).sort();
  for (const file of ["addon.ftl", "mainWindow.ftl", "preferences.ftl"]) {
    const en = fs.readFileSync(path.join(rootDir, "addon", "locale", "en-US", file), "utf8");
    const zh = fs.readFileSync(path.join(rootDir, "addon", "locale", "zh-CN", file), "utf8");
    assert.deepEqual(extractKeys(en), extractKeys(zh), `FTL key mismatch in ${file}`);
    assert.match(en, /[A-Za-z]{4,}/, `${file} en-US should contain English translations`);
    assert.match(zh, /[\u4e00-\u9fa5]/, `${file} zh-CN should contain Simplified Chinese`);
  }
});
