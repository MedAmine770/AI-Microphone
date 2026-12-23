// Messages and status shared by the page script, bridge, worklet, background and popup.
import type { ChainState } from "../../../dsp/src/chain.ts";

export type Backend = "wasm" | "js";

/** Why ClearMic handed the site the normal mic instead of the processed one. */
export type FallbackReason = "paused" | "worklet-blocked" | "no-audio" | "error";

export interface PipelineStatus {
  id: string;
  state: "working" | "fallback" | "ended";
  reason?: FallbackReason;
  detail?: string;
  backend?: Backend;
  /** "chrome" when the computer was too slow and Chrome's own noise suppression took over. */
  noiseBy?: "clearmic" | "chrome" | "off";
  chainLatencyMs?: number;
  micLabel?: string;
  snrDb?: number | null;
  noiseStrength?: number;
  levelerGainDb?: number;
  cpuLoad?: number;
  updatedAt: number;
}

/** Everything one frame reports to the background. */
export interface FrameStatus {
  host: string;
  /** Times the site asked for the mic while ClearMic was off (globally or for this site). */
  offRequests: number;
  pipelines: PipelineStatus[];
  updatedAt: number;
}

export interface UserSettings {
  enabled: boolean;
  noise: boolean;
  tone: boolean;
}

export const DEFAULT_USER_SETTINGS: UserSettings = { enabled: true, noise: true, tone: true };

/** Config the bridge sends to the page script. */
export interface PageConfig {
  active: boolean;
  offReason: "global" | "site" | null;
  chainSettings: unknown;
  micStates: Record<string, ChainState>;
  workletUrl: string;
}

/** Worklet → page messages. */
export type WorkletMsg =
  | { type: "ready"; backend: Backend; latency: number; wasmError?: string }
  | { type: "alive" }
  | { type: "stats"; vad: number; snrDb: number | null; noiseStrength: number; levelerGainDb: number; load: number; bypassCount: number; rumble: boolean }
  | { type: "state"; state: ChainState }
  | { type: "overload"; load: number };

/** Page → worklet messages. */
export type WorkletCmd =
  | { type: "settings"; settings: unknown }
  | { type: "denoiser-off" }
  | { type: "stop" };

export const MAX_SAVED_MICS = 20;

/** Turns the popup's simple switches into chain settings. */
export function chainSettingsFor(u: UserSettings, siteOn: boolean): unknown {
  return {
    enabled: u.enabled && siteOn,
    noise: { enabled: u.noise },
    tone: { auto: u.tone },
  };
}
