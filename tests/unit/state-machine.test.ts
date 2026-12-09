import { describe, expect, it } from "vitest";
import { GAME_PHASES } from "@werewolf-gm/shared";
import {
  PHASE_TRANSITIONS,
  canTransition,
  initialPhaseState,
  isDeadlineReached,
  pausePhase,
  resumePhase,
  transitionPhase,
} from "@werewolf-gm/game-engine";

const base = () => initialPhaseState({ now: 1_000, eventId: "e0" });

describe("PHASE_TRANSITIONS", () => {
  it("defines every phase", () => {
    for (const phase of GAME_PHASES) {
      expect(PHASE_TRANSITIONS[phase]).toBeDefined();
    }
  });

  it("allows the v1.0.0 transitions", () => {
    expect(canTransition("LOBBY", "ROLE_ASSIGNMENT")).toBe(true);
    expect(canTransition("ROLE_ASSIGNMENT", "NIGHT")).toBe(true);
    expect(canTransition("NIGHT", "NIGHT_RESOLUTION")).toBe(true);
    expect(canTransition("NIGHT_RESOLUTION", "DAY")).toBe(true);
    expect(canTransition("DAY", "VOTING")).toBe(true);
    expect(canTransition("VOTING", "VOTE_RESOLUTION")).toBe(true);
    expect(canTransition("VOTE_RESOLUTION", "NIGHT")).toBe(true);
    expect(canTransition("VOTE_RESOLUTION", "FINISHED")).toBe(true);
    expect(canTransition("DAY", "FINISHED")).toBe(true);
    expect(canTransition("LOBBY", "CANCELLED")).toBe(true);
  });

  it("allows the approved additions (P-03, P-05)", () => {
    expect(canTransition("NIGHT_RESOLUTION", "FINISHED")).toBe(true);
    expect(canTransition("VOTE_RESOLUTION", "VOTING")).toBe(true);
    for (const phase of GAME_PHASES) {
      if (phase === "FINISHED" || phase === "CANCELLED") continue;
      expect(canTransition(phase, "CANCELLED")).toBe(true);
    }
  });

  it("rejects skipping phases and leaving terminal phases", () => {
    expect(canTransition("LOBBY", "NIGHT")).toBe(false);
    expect(canTransition("NIGHT", "DAY")).toBe(false);
    expect(canTransition("VOTING", "NIGHT")).toBe(false);
    expect(PHASE_TRANSITIONS.FINISHED).toEqual([]);
    expect(PHASE_TRANSITIONS.CANCELLED).toEqual([]);
  });
});

describe("transitionPhase", () => {
  it("increments phaseVersion and sets the server deadline", () => {
    const r = transitionPhase(base(), {
      to: "ROLE_ASSIGNMENT",
      now: 2_000,
      reason: "GM_START",
      eventId: "e1",
      durationMs: 5_000,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({
      phase: "ROLE_ASSIGNMENT",
      phaseVersion: 2,
      startedAt: 2_000,
      deadlineAt: 7_000,
      transitionReason: "GM_START",
      eventId: "e1",
      pausedAt: null,
    });
  });

  it("rejects an invalid transition", () => {
    const r = transitionPhase(base(), {
      to: "DAY",
      now: 2_000,
      reason: "x",
      eventId: "e1",
      durationMs: null,
    });
    expect(r).toEqual({
      ok: false,
      error: expect.objectContaining({ code: "INVALID_PHASE_TRANSITION" }) as unknown,
    });
  });

  it("rejects a stale phaseVersion", () => {
    const r = transitionPhase(base(), {
      to: "ROLE_ASSIGNMENT",
      now: 2_000,
      reason: "x",
      eventId: "e1",
      durationMs: null,
      expectedPhaseVersion: 0,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("STALE_PHASE_VERSION");
  });
});

describe("pause / resume", () => {
  const night = () => {
    const assigned = transitionPhase(base(), {
      to: "ROLE_ASSIGNMENT",
      now: 0,
      reason: "x",
      eventId: "e1",
      durationMs: null,
    });
    if (!assigned.ok) throw new Error("setup");
    const r = transitionPhase(assigned.value, {
      to: "NIGHT",
      now: 10_000,
      reason: "x",
      eventId: "e2",
      durationMs: 60_000,
    });
    if (!r.ok) throw new Error("setup");
    return r.value;
  };

  it("extends the deadline by the paused duration", () => {
    const paused = pausePhase(night(), 20_000);
    expect(paused.ok).toBe(true);
    if (!paused.ok) return;
    expect(isDeadlineReached(paused.value, 1_000_000)).toBe(false);
    const resumed = resumePhase(paused.value, 50_000);
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) return;
    expect(resumed.value.deadlineAt).toBe(70_000 + 30_000);
    expect(resumed.value.pausedAt).toBeNull();
  });

  it("only allows CANCELLED while paused", () => {
    const paused = pausePhase(night(), 20_000);
    if (!paused.ok) throw new Error("setup");
    const toResolution = transitionPhase(paused.value, {
      to: "NIGHT_RESOLUTION",
      now: 30_000,
      reason: "x",
      eventId: "e3",
      durationMs: null,
    });
    expect(toResolution.ok).toBe(false);
    const cancelled = transitionPhase(paused.value, {
      to: "CANCELLED",
      now: 30_000,
      reason: "GM_FORCE_END",
      eventId: "e3",
      durationMs: null,
    });
    expect(cancelled.ok).toBe(true);
  });

  it("rejects pausing in LOBBY or terminal phases and double pause", () => {
    expect(pausePhase(base(), 0).ok).toBe(false);
    const paused = pausePhase(night(), 1);
    if (!paused.ok) throw new Error("setup");
    expect(pausePhase(paused.value, 2).ok).toBe(false);
    expect(resumePhase(night(), 2).ok).toBe(false);
  });

  it("treats the exact deadline instant as reached", () => {
    const s = night();
    expect(isDeadlineReached(s, 69_999)).toBe(false);
    expect(isDeadlineReached(s, 70_000)).toBe(true);
  });
});
