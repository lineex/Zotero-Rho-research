# Zotero Rho Research

Rho Research Workbench integration for Zotero 11, built with the
[windingwind Zotero Plugin Template](https://github.com/windingwind/zotero-plugin-template)
and `zotero-plugin-scaffold`.

## Features

- Adds **Rho Research Workbench** and **Set Rho service URL…** to Zotero's
  **Tools** menu.
- Opens the running Rho WebUI in a Zotero-owned window. Workbench functions are
  served by the running Rho service.
- Defaults to `http://127.0.0.1:57881/` and shows a visible connection status.
- Registers the menu through Zotero `MenuManager` and a direct XUL menu fallback.

## Build

Requires Node.js 22.22 or newer and npm.

```powershell
npm.cmd install
npm.cmd run build
```

The installable package is `dist/rho-research-workbench.xpi`.

## Install

In Zotero 11, open **Tools → Plugins**, open the gear menu, select **Install
Plugin From File…**, and choose `dist/rho-research-workbench.xpi`. Restart when
Zotero prompts. Start Rho, then choose **Tools → Rho Research Workbench**.
Use **Tools → Set Rho service URL…** if Rho runs at another address.

## Development and verification

`addon/` contains the Zotero manifest, bootstrap, preferences, locale and XUL
window. `src/` contains the TypeScript plugin logic. The build runs the template
scaffold and TypeScript checks. Build success does not replace checking the
installed menu and workbench window in Zotero 11.

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE).
