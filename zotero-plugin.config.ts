import { defineConfig } from "zotero-plugin-scaffold";
import pkg from "./package.json";

export default defineConfig({
  source: ["src", "addon"],
  dist: "dist",
  name: pkg.config.addonName,
  id: pkg.config.addonID,
  namespace: pkg.config.addonRef,
  updateURL: `https://github.com/lineex/Zotero-Rho-research/releases/download/release/${
    pkg.version.includes("-") ? "update-beta.json" : "update.json"
  }`,
  xpiDownloadLink:
    "https://github.com/lineex/Zotero-Rho-research/releases/download/v{{version}}/zotero-rho-research.xpi",
  build: {
    assets: ["addon/**/*.*"],
    define: {
      ...pkg.config,
      author: pkg.author,
      description: pkg.description,
      homepage: pkg.homepage,
      buildVersion: pkg.version,
      buildTime: "{{buildTime}}",
      updateURL: `https://github.com/lineex/Zotero-Rho-research/releases/download/release/${
        pkg.version.includes("-") ? "update-beta.json" : "update.json"
      }`,
    },
    prefs: { prefix: pkg.config.prefsPrefix },
    esbuildOptions: [
      {
        entryPoints: ["src/index.ts"],
        bundle: true,
        target: "firefox115",
        outfile: "addon/content/scripts/zoteroRhoResearch.js",
      },
      {
        entryPoints: ["src/workspace/app.ts"],
        bundle: true,
        target: "firefox115",
        outfile: "addon/content/scripts/workspace.js",
      },
      {
        entryPoints: ["src/core/index.ts"],
        bundle: true,
        platform: "neutral",
        format: "esm",
        target: "es2022",
        outfile: "dist/core-test-bundle.mjs",
      },
    ],
  },
});
