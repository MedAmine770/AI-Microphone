// Popup: shows the truth for the current tab and the four switches.
import { describeStatus } from "../shared/status.ts";
import { DEFAULT_USER_SETTINGS, type FrameStatus, type UserSettings } from "../shared/types.ts";

declare const chrome: any;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function activeTabId(): Promise<number | null> {
  const fromUrl = new URLSearchParams(location.search).get("tabId"); // used by tests
  if (fromUrl) return Number(fromUrl);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id ?? null;
}

async function siteOf(tabId: number | null): Promise<string | null> {
  if (tabId === null) return null;
  try {
    const r = await chrome.tabs.sendMessage(tabId, { type: "site?" }, { frameId: 0 });
    return typeof r?.host === "string" ? r.host : null;
  } catch {
    return null; // no ClearMic script in this tab
  }
}

async function render(): Promise<void> {
  const tabId = await activeTabId();
  const [store, host, tabStatus] = await Promise.all([
    chrome.storage.local.get(["settings", "sites"]),
    siteOf(tabId),
    tabId === null ? { frames: {} } : chrome.runtime.sendMessage({ type: "get-tab-status", tabId }),
  ]);
  const settings: UserSettings = { ...DEFAULT_USER_SETTINGS, ...(store.settings ?? {}) };
  const siteOn = host ? (store.sites ?? {})[host] !== false : true;
  const view = describeStatus({ settings, host, siteOn, frames: (tabStatus?.frames ?? {}) as Record<string, FrameStatus> });

  $("status").className = `status ${view.kind}`;
  $("status-title").textContent = view.title;
  $("status-text").textContent = view.text;
  $("status-detail").textContent = view.detail;

  $<HTMLInputElement>("enabled").checked = settings.enabled;
  $<HTMLInputElement>("noise").checked = settings.noise;
  $<HTMLInputElement>("tone").checked = settings.tone;
  const siteBox = $<HTMLInputElement>("site-on");
  siteBox.checked = siteOn;
  siteBox.disabled = !host;
  $("site").textContent = host ?? "this site";
  for (const id of ["site-on", "noise", "tone"]) $<HTMLInputElement>(id).disabled ||= !settings.enabled;
  if (host) siteBox.disabled = !settings.enabled;
}

async function saveSettings(patch: Partial<UserSettings>): Promise<void> {
  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: { ...DEFAULT_USER_SETTINGS, ...(settings ?? {}), ...patch } });
}

$("enabled").addEventListener("change", (e) => saveSettings({ enabled: (e.target as HTMLInputElement).checked }));
$("noise").addEventListener("change", (e) => saveSettings({ noise: (e.target as HTMLInputElement).checked }));
$("tone").addEventListener("change", (e) => saveSettings({ tone: (e.target as HTMLInputElement).checked }));
$("site-on").addEventListener("change", async (e) => {
  const host = $("site").textContent!;
  const { sites } = await chrome.storage.local.get("sites");
  const next = { ...(sites ?? {}) };
  if ((e.target as HTMLInputElement).checked) delete next[host];
  else next[host] = false;
  await chrome.storage.local.set({ sites: next });
});
$("test").addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("testpage.html") }));

chrome.storage.onChanged.addListener(() => render());
render();
setInterval(render, 1000); // live status while the popup is open
