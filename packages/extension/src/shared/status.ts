// Turns what the tab reported into the popup's message. Pure function, unit-tested.
// Three outcomes only, always the truth: Working / Not active on this call (+ what to do) / Off.
import type { FrameStatus, PipelineStatus, UserSettings } from "./types.ts";

export interface StatusView {
  kind: "working" | "inactive" | "off";
  title: string;
  text: string;
  detail: string;
}

export interface StatusInput {
  settings: UserSettings;
  /** null when no ClearMic script answered in this tab (browser page, or opened before install). */
  host: string | null;
  siteOn: boolean;
  frames: Record<string, FrameStatus>;
}

const REASON: Record<NonNullable<PipelineStatus["reason"]>, string> = {
  paused:
    "This site turned on your mic before the page was allowed to play audio, so your normal mic is in use. " +
    "To fix: click anywhere on the page, then turn your mic off and on in the call.",
  "worklet-blocked":
    "This site blocks ClearMic's audio code, so your normal mic is in use. There's no fix on this site yet.",
  "no-audio":
    "No sound reached ClearMic from your mic, so your normal mic is in use. " +
    "To fix: check your mic is connected, then turn your mic off and on in the call.",
  error:
    "Something went wrong, so your normal mic is in use. " +
    "To fix: turn your mic off and on in the call. If it happens again, reload the page.",
};

export function describeStatus(s: StatusInput): StatusView {
  if (!s.settings.enabled) {
    return { kind: "off", title: "Off", text: "ClearMic is switched off. Your normal mic is in use.", detail: "" };
  }
  if (s.host === null) {
    return {
      kind: "inactive",
      title: "Not active on this page",
      text: "ClearMic isn't running here. If this is a call, reload the page and rejoin. (It can't run on browser pages such as Settings or the Web Store.)",
      detail: "",
    };
  }
  if (!s.siteOn) {
    return { kind: "off", title: `Off for ${s.host}`, text: "Your normal mic is in use on this site.", detail: "" };
  }
  const all = Object.values(s.frames).flatMap((f) => f.pipelines);
  const working = all.filter((p) => p.state === "working");
  if (working.length) {
    const p = working.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
    const noise = !s.settings.noise
      ? "Noise removal off"
      : p.noiseBy === "chrome"
        ? "Noise removal by Chrome (this computer is too slow for ClearMic's)"
        : `Noise removal ${p.noiseStrength === undefined ? "on" : p.noiseStrength < 0.05 ? "standing by (your mic is clean)" : `at ${Math.round(p.noiseStrength * 100)}%`}`;
    const bits = [
      noise,
      p.chainLatencyMs !== undefined ? `adds ${Math.round(p.chainLatencyMs)} ms` : "",
      p.backend === "js" ? "compatibility mode" : "",
      p.micLabel ? `mic: ${p.micLabel}` : "",
    ].filter(Boolean);
    return { kind: "working", title: "Working", text: "Your mic is being cleaned up on this call.", detail: bits.join(" · ") };
  }
  const fallbacks = all.filter((p) => p.state === "fallback");
  if (fallbacks.length) {
    const p = fallbacks.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
    return { kind: "inactive", title: "Not active on this call", text: REASON[p.reason ?? "error"], detail: p.detail ? `Details: ${p.detail}` : "" };
  }
  if (Object.values(s.frames).some((f) => f.offRequests > 0)) {
    return {
      kind: "inactive",
      title: "Not active on this call",
      text: "ClearMic was off when this site turned on your mic. To start it: turn your mic off and on in the call.",
      detail: "",
    };
  }
  return {
    kind: "inactive",
    title: "Not active on this call",
    text: "This page isn't using your mic right now. ClearMic starts by itself when it does. Already in a call? Turn your mic off and on, or reload the page.",
    detail: "",
  };
}
