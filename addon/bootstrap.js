var chromeHandle;

function install(data, reason) {}

async function startup({ id, version, resourceURI, rootURI }, reason) {
  const aomStartup = Components.classes[
    "@mozilla.org/addons/addon-manager-startup;1"
  ].getService(Components.interfaces.amIAddonManagerStartup);
  const manifestURI = Services.io.newURI(rootURI + "manifest.json");
  chromeHandle = aomStartup.registerChrome(manifestURI, [
    ["content", "__addonRef__", rootURI + "content/"],
  ]);

  const ctx = {
    rootURI,
    addonID: id || "__addonID__",
    addonVersion: version || "__buildVersion__",
  };
  ctx._globalThis = ctx;
  const baseURI = rootURI.endsWith("/") ? rootURI : `${rootURI}/`;
  Services.scriptloader.loadSubScript(
    `${baseURI}content/scripts/__addonRef__.js`,
    ctx,
  );
  try {
    await Zotero.__addonInstance__?.hooks.onStartup();
  } catch (error) {
    Zotero.debug(`__addonName__ startup failed: ${error}`);
    Zotero.logError(error);
  }
}

async function onMainWindowLoad({ window }, reason) {
  try {
    await Zotero.__addonInstance__?.hooks.onMainWindowLoad(window);
  } catch (error) {
    Zotero.debug(`__addonName__ onMainWindowLoad failed: ${error}`);
    Zotero.logError(error);
  }
}

async function onMainWindowUnload({ window }, reason) {
  try {
    await Zotero.__addonInstance__?.hooks.onMainWindowUnload(window);
  } catch (error) {
    Zotero.debug(`__addonName__ onMainWindowUnload failed: ${error}`);
  }
}

async function shutdown({ rootURI }, reason) {
  if (reason === APP_SHUTDOWN) {
    return;
  }
  try {
    await Zotero.__addonInstance__?.hooks.onShutdown();
  } catch (error) {
    Zotero.debug(`__addonName__ shutdown failed: ${error}`);
  }
  if (chromeHandle) {
    chromeHandle.destruct();
    chromeHandle = null;
  }
}

function uninstall(data, reason) {}
