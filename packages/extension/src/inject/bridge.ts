// Bridge (extension's isolated world, every frame): settings, RNNoise bytes, status and saved
// mic state, between the page script and the rest of the extension.
import { chainSettingsFor, DEFAULT_USER_SETTINGS, MAX_SAVED_MICS, type PageConfig, type UserSettings } from "../shared/types.ts";

declare const chrome: any;

let port: MessagePort | null = null;

async function buildConfig(): Promise<PageConfig> {
  const { settings, sites, micStates } = await chrome.storage.local.get(["settings", "sites", "micStates"]);
  const u: UserSettings = { ...DEFAULT_USER_SETTINGS, ...(settings ?? {}) };
  const siteOn = (sites ?? {})[location.hostname] !== false;
  return {
    active: u.enabled && siteOn,
    offReason: !u.enabled ? "global" : !siteOn ? "site" : null,
    chainSettings: chainSettingsFor(u, siteOn),
    micStates: micStates ?? {},
    workletUrl: chrome.runtime.getURL("worklet.js"),
  };
}

async function sendConfig(): Promise<void> {
  if (!port) return;
  try {
    port.postMessage({ type: "config", config: await buildConfig() });
  } catch {
    /* extension reloaded: this frame's bridge is orphaned */
  }
}

async function onPageMessage(ev: MessageEvent): Promise<void> {
  const m = ev.data;
  if (m?.type === "need-wasm") {
    try {
      const bytes = await (await fetch(chrome.runtime.getURL("rnnoise.wasm"))).arrayBuffer();
      port!.postMessage({ type: "wasm", bytes }, [bytes]);
    } catch {
      port!.postMessage({ type: "wasm", bytes: null });
    }
  } else if (m?.type === "status") {
    chrome.runtime.sendMessage({ type: "frame-status", status: m.status }).catch?.(() => {});
  } else if (m?.type === "mic-state" && typeof m.label === "string" && m.state) {
    const { micStates } = await chrome.storage.local.get("micStates");
    const all: Record<string, unknown> = micStates ?? {};
    delete all[m.label]; // re-insert last = most recent
    all[m.label] = m.state;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_SAVED_MICS))) delete all[k];
    await chrome.storage.local.set({ micStates: all });
  }
}

// Handshake with the page script: answer exactly one hello (sent before the site's scripts run).
window.addEventListener("message", function onHello(ev: MessageEvent) {
  if (ev.source !== window || ev.data?.type !== "clearmic:hello" || port) return;
  window.removeEventListener("message", onHello);
  const ch = new MessageChannel();
  port = ch.port1;
  port.onmessage = onPageMessage;
  window.postMessage({ type: "clearmic:port" }, "*", [ch.port2]);
  sendConfig();
});
// In case this script ran after the page script's hello: ask it to say hello again.
window.postMessage({ type: "clearmic:bridge-ready" }, "*");

chrome.storage.onChanged.addListener((changes: Record<string, unknown>, area: string) => {
  if (area === "local" && ("settings" in changes || "sites" in changes)) sendConfig();
});

// The popup asks the top frame which site this is.
chrome.runtime.onMessage.addListener((msg: any, _sender: unknown, reply: (r: unknown) => void) => {
  if (msg?.type === "site?" && window === window.top) reply({ host: location.hostname });
});
