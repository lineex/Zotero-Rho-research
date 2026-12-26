import { ICON_48 } from "./constants";
import { getString } from "./locale";

declare const Zotero: any;

export function showToast(
  message: string,
  kind: "success" | "error" | "info" = "info",
  durationMs = 4200,
): void {
  try {
    const win = Zotero.getMainWindow?.();
    const pw = new Zotero.ProgressWindow({ window: win, closeOnClick: true });
    pw.changeHeadline(
      getString("addon-name", undefined, "Rho Research Workbench"),
      ICON_48,
    );
    const icon =
      kind === "success"
        ? "chrome://zotero/skin/tick.png"
        : kind === "error"
          ? "chrome://zotero/skin/cross.png"
          : ICON_48;
    pw.addLines(message, icon);
    pw.show();
    pw.startCloseTimer(durationMs);
  } catch {
    try {
      Zotero.getMainWindow?.()?.alert?.(message);
    } catch {
      Zotero.debug(`[RhoToast:${kind}] ${message}`);
    }
  }
}
