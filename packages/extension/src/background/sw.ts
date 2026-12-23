// Background service worker: keeps each tab's ClearMic status for the popup.
// Status lives in storage.session, so it survives the worker being stopped and restarted.
import type { FrameStatus } from "../shared/types.ts";

declare const chrome: any;

const key = (tabId: number) => `tab:${tabId}`;

chrome.runtime.onMessage.addListener((msg: any, sender: any, reply: (r: unknown) => void) => {
  if (msg?.type === "frame-status" && sender.tab?.id !== undefined) {
    const k = key(sender.tab.id);
    chrome.storage.session.get(k).then((r: any) => {
      const entry = r[k] ?? { frames: {} };
      entry.frames[String(sender.frameId ?? 0)] = msg.status as FrameStatus;
      return chrome.storage.session.set({ [k]: entry });
    });
    return false;
  }
  if (msg?.type === "get-tab-status" && typeof msg.tabId === "number") {
    chrome.storage.session.get(key(msg.tabId)).then((r: any) => reply(r[key(msg.tabId)] ?? { frames: {} }));
    return true; // async reply
  }
  return false;
});

chrome.tabs.onRemoved.addListener((tabId: number) => chrome.storage.session.remove(key(tabId)));
chrome.tabs.onUpdated.addListener((tabId: number, info: any) => {
  if (info.status === "loading") chrome.storage.session.remove(key(tabId)); // new page: old status is stale
});
