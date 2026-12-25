var chromeHandle;

function install(data, reason) {}

async function startup({ rootURI }) {
  const aomStartup = Components.classes[
    "@mozilla.org/addons/addon-manager-startup;1"
  ].getService(Components.interfaces.amIAddonManagerStartup);
  const manifestURI = Services.io.newURI(rootURI + "manifest.json");
  chromeHandle = aomStartup.registerChrome(manifestURI, [
    ["content", "zoteroRhoResearch", rootURI + "content/"],
  ]);

  const ctx = { rootURI };
  ctx._globalThis = ctx;
  Services.scriptloader.loadSubScript(
    `${rootURI}/content/scripts/zoteroRhoResearch.js`,
    ctx,
  );
  try {
    await Zotero.ZoteroRhoResearch.hooks.onStartup();
  } catch (error) {
    Zotero.debug(`Zotero Rho Research startup failed: ${error}`);
  }
}

async function onMainWindowLoad({ window }) {
  await Zotero.ZoteroRhoResearch?.hooks.onMainWindowLoad(window);
}

async function onMainWindowUnload({ window }) {
  await Zotero.ZoteroRhoResearch?.hooks.onMainWindowUnload(window);
}

async function shutdown({ rootURI }, reason) {
  if (reason === APP_SHUTDOWN) return;
  await Zotero.ZoteroRhoResearch?.hooks.onShutdown();
  chromeHandle?.destruct();
  chromeHandle = null;
}

function uninstall(data, reason) {}
