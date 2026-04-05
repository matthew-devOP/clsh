/**
 * App-internal clipboard — separate from the OS clipboard.
 * Used by the AppleKeyboard "📋A" paste button to share text
 * between terminal sessions without touching the system clipboard.
 */

let appClipboard = '';

export function setAppClipboard(text: string): void {
  appClipboard = text;
}

export function getAppClipboard(): string {
  return appClipboard;
}
