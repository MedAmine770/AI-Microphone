// The popup must always tell the truth: Working / Not active on this call (+ what to do) / Off.
import { describe, expect, it } from "vitest";
import { describeStatus } from "../src/shared/status.ts";
import { DEFAULT_USER_SETTINGS, type FrameStatus, type PipelineStatus } from "../src/shared/types.ts";

const frame = (pipelines: Partial<PipelineStatus>[], offRequests = 0): Record<string, FrameStatus> => ({
  "0": { host: "meet.google.com", offRequests, updatedAt: 1, pipelines: pipelines.map((p, i) => ({ id: `p${i}`, state: "working", updatedAt: i, ...p }) as PipelineStatus) },
});
const base = { settings: DEFAULT_USER_SETTINGS, host: "meet.google.com", siteOn: true, frames: {} };

describe("popup status", () => {
  it("Off when switched off, whatever else is going on", () => {
    const v = describeStatus({ ...base, settings: { ...DEFAULT_USER_SETTINGS, enabled: false }, frames: frame([{}]) });
    expect([v.kind, v.title]).toEqual(["off", "Off"]);
  });
  it("Off for this site", () => {
    expect(describeStatus({ ...base, siteOn: false }).title).toBe("Off for meet.google.com");
  });
  it("Not active on a page without ClearMic (opened before install, browser pages)", () => {
    const v = describeStatus({ ...base, host: null });
    expect(v.kind).toBe("inactive");
    expect(v.text).toMatch(/reload/);
  });
  it("Working, with details", () => {
    const v = describeStatus({ ...base, frames: frame([{ noiseStrength: 0.62, chainLatencyMs: 21, backend: "js", micLabel: "USB mic" }]) });
    expect(v.title).toBe("Working");
    expect(v.detail).toBe("Noise removal at 62% · adds 21 ms · compatibility mode · mic: USB mic");
  });
  it("Working wins over an older fallback in another call", () => {
    const v = describeStatus({ ...base, frames: frame([{ state: "fallback", reason: "paused" }, {}]) });
    expect(v.title).toBe("Working");
  });
  it.each(["paused", "worklet-blocked", "no-audio", "error"] as const)("fallback '%s' says what to do", (reason) => {
    const v = describeStatus({ ...base, frames: frame([{ state: "fallback", reason, detail: "x" }]) });
    expect(v.title).toBe("Not active on this call");
    expect(v.text).toMatch(/normal mic is in use/);
    expect(v.detail).toBe("Details: x");
  });
  it("mic turned on while ClearMic was off", () => {
    const v = describeStatus({ ...base, frames: frame([], 1) });
    expect(v.text).toMatch(/turn your mic off and on/);
  });
  it("after the call's mic stopped: not active, starts by itself next time", () => {
    const v = describeStatus({ ...base, frames: frame([{ state: "ended" }]) });
    expect(v.title).toBe("Not active on this call");
    expect(v.text).toMatch(/starts by itself/);
  });
});
