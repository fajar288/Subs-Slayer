import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";

export function isTauriRuntime(): boolean {
  if (typeof window === "undefined") return false;
  return "__TAURI_INTERNALS__" in window;
}

export async function pickLocalFile(
  title: string,
  extensions: string[],
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({
    title,
    multiple: false,
    directory: false,
    filters: [{ name: title, extensions }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickSaveFile(
  title: string,
  defaultPath: string,
  extensions: string[],
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await save({
    title,
    defaultPath,
    filters: [{ name: title, extensions }],
  });
  return typeof selected === "string" ? selected : null;
}

export function triggerBrowserDownload(
  fileName: string,
  content: BlobPart,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function triggerDataUrlDownload(fileName: string, dataUrl: string): void {
  const anchor = document.createElement("a");
  anchor.href = dataUrl;
  anchor.download = fileName;
  anchor.click();
}

export async function listenBridgeEvents(onEvent: () => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen("bridge://trial-tracked", () => {
    onEvent();
  });
}

export async function listenWindowFileDrop(
  onDropPaths: (paths: string[]) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  try {
    return await getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "drop" && event.payload.paths.length > 0) {
        onDropPaths(event.payload.paths);
      }
    });
  } catch {
    return () => {};
  }
}
