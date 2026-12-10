import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROOM_SETTINGS,
  MAX_COMPOSITION_ENTRIES,
  MAX_CLIENT_MESSAGE_LENGTH,
  NIGHT_MESSAGE_PADDED_LENGTH,
  ROOM_CODE_ALPHABET,
  clientMessageSchema,
  createRoomRequestSchema,
  displayNameSchema,
  joinRoomRequestSchema,
  roomCodeSchema,
  roomSettingsSchema,
} from "@werewolf-gm/shared";

describe("displayNameSchema", () => {
  it("accepts and trims Japanese names", () => {
    expect(displayNameSchema.parse("  たろう  ")).toBe("たろう");
  });

  it("counts code points, not UTF-16 units", () => {
    expect(displayNameSchema.safeParse("🐺".repeat(20)).success).toBe(true);
    expect(displayNameSchema.safeParse("🐺".repeat(21)).success).toBe(false);
  });

  it("rejects empty names and control characters", () => {
    expect(displayNameSchema.safeParse("   ").success).toBe(false);
    expect(displayNameSchema.safeParse("a\nb").success).toBe(false);
    expect(displayNameSchema.safeParse("a\u0000b").success).toBe(false);
  });
});

describe("roomCodeSchema", () => {
  it("normalizes to upper case", () => {
    expect(roomCodeSchema.parse("abcdef")).toBe("ABCDEF");
  });

  it("rejects ambiguous characters and wrong length", () => {
    expect(ROOM_CODE_ALPHABET).not.toMatch(/[01OIL]/);
    expect(roomCodeSchema.safeParse("ABCDE0").success).toBe(false);
    expect(roomCodeSchema.safeParse("ABCDE").success).toBe(false);
    expect(roomCodeSchema.safeParse("ABCDEFG").success).toBe(false);
  });
});

describe("request schemas", () => {
  it("defaults to the automatic GM and refuses modes not yet playable (D-033 / P-47)", () => {
    expect(createRoomRequestSchema.parse({})).toEqual({ gmMode: "AUTO_GM" });
    expect(createRoomRequestSchema.safeParse({ gmMode: "HUMAN_GM" }).success).toBe(false);
    expect(createRoomRequestSchema.safeParse({ gmMode: "HYBRID_GM" }).success).toBe(false);
  });

  it("rejects unknown keys (no mass assignment)", () => {
    expect(createRoomRequestSchema.safeParse({ gmMode: "AUTO_GM", gmId: "x" }).success).toBe(false);
    expect(joinRoomRequestSchema.safeParse({ displayName: "a", playerId: "x" }).success).toBe(
      false,
    );
  });

  it("parses HELLO and rejects unknown message types", () => {
    expect(clientMessageSchema.parse({ type: "HELLO" })).toEqual({
      type: "HELLO",
      lastSequence: 0,
    });
    expect(clientMessageSchema.safeParse({ type: "GM_COMMAND" }).success).toBe(false);
    expect(clientMessageSchema.safeParse({ type: "HELLO", lastSequence: -1 }).success).toBe(false);
  });
});

const COMMAND = { commandId: "8f14e45f-ceea-467f-a0e6-8b5b2f0e1d2c", phaseVersion: 3 };

describe("client commands (P-36)", () => {
  it("requires a command ID and the phase version on every operation", () => {
    expect(clientMessageSchema.safeParse({ type: "PLAYER_READY", ...COMMAND }).success).toBe(true);
    expect(clientMessageSchema.safeParse({ type: "PLAYER_READY", phaseVersion: 3 }).success).toBe(
      false,
    );
    expect(
      clientMessageSchema.safeParse({ type: "PLAYER_READY", ...COMMAND, commandId: "abc" }).success,
    ).toBe(false);
    expect(
      clientMessageSchema.safeParse({ type: "PLAYER_READY", ...COMMAND, phaseVersion: 0 }).success,
    ).toBe(false);
  });

  it("parses each GM command and rejects extra fields", () => {
    for (const command of [
      { type: "START" },
      { type: "FORCE_ADVANCE" },
      { type: "PAUSE" },
      { type: "RESUME" },
      { type: "CANCEL" },
      { type: "REMATCH" },
      { type: "REMOVE_PLAYER", playerId: "p_1" },
      { type: "UPDATE_SETTINGS", settings: DEFAULT_ROOM_SETTINGS },
    ]) {
      expect(
        clientMessageSchema.safeParse({ type: "GM_COMMAND", ...COMMAND, command }).success,
        command.type,
      ).toBe(true);
    }
    expect(
      clientMessageSchema.safeParse({
        type: "GM_COMMAND",
        ...COMMAND,
        command: { type: "START", force: true },
      }).success,
    ).toBe(false);
    expect(
      clientMessageSchema.safeParse({ type: "GM_COMMAND", ...COMMAND, command: { type: "EVAL" } })
        .success,
    ).toBe(false);
  });

  it("accepts only spaces as night padding, up to 1KB (P-42)", () => {
    const action = { type: "ABILITY", abilityId: "werewolf.attack", targetIds: ["p_1"] };
    const base = { type: "PLAYER_ACTION", ...COMMAND, action };
    expect(clientMessageSchema.safeParse({ ...base, pad: " ".repeat(300) }).success).toBe(true);
    expect(clientMessageSchema.safeParse({ ...base, pad: "x" }).success).toBe(false);
    expect(clientMessageSchema.safeParse({ ...base, pad: " ".repeat(1025) }).success).toBe(false);
    expect(NIGHT_MESSAGE_PADDED_LENGTH).toBeLessThan(MAX_CLIENT_MESSAGE_LENGTH);
  });

  it("checks dummy answers and vote targets", () => {
    const dummy = (answer: unknown) =>
      clientMessageSchema.safeParse({
        type: "PLAYER_ACTION",
        ...COMMAND,
        action: { type: "DUMMY", answer },
      }).success;
    expect(dummy({ type: "SELECT_SHAPE", shape: "STAR" })).toBe(true);
    expect(dummy({ type: "SELECT_SHAPE", shape: "HEART" })).toBe(false);
    expect(dummy({ type: "PATTERN", sequence: Array(17).fill(0) })).toBe(false);
    expect(
      clientMessageSchema.safeParse({ type: "PLAYER_VOTE", ...COMMAND, targetId: null }).success,
    ).toBe(true);
    expect(
      clientMessageSchema.safeParse({ type: "PLAYER_VOTE", ...COMMAND, targetId: "a b" }).success,
    ).toBe(false);
  });
});

describe("roomSettingsSchema (P-38)", () => {
  it("accepts the defaults and a custom composition", () => {
    expect(roomSettingsSchema.parse(DEFAULT_ROOM_SETTINGS)).toEqual(DEFAULT_ROOM_SETTINGS);
    const custom = { ...DEFAULT_ROOM_SETTINGS, composition: { werewolf: 1, villager: 3 } };
    expect(roomSettingsSchema.safeParse(custom).success).toBe(true);
  });

  it("rejects timers outside the limits, unknown keys and oversized compositions", () => {
    const withTimers = (t: Partial<typeof DEFAULT_ROOM_SETTINGS.timers>) => ({
      ...DEFAULT_ROOM_SETTINGS,
      timers: { ...DEFAULT_ROOM_SETTINGS.timers, ...t },
    });
    expect(roomSettingsSchema.safeParse(withTimers({ nightSeconds: 9 })).success).toBe(false);
    expect(roomSettingsSchema.safeParse(withTimers({ dayDiscussionSeconds: 1801 })).success).toBe(
      false,
    );
    expect(
      roomSettingsSchema.safeParse({ ...DEFAULT_ROOM_SETTINGS, gmMode: "AUTO_GM" }).success,
    ).toBe(false);
    expect(
      roomSettingsSchema.safeParse({ ...DEFAULT_ROOM_SETTINGS, composition: { Werewolf: 1 } })
        .success,
    ).toBe(false);
    const many = Object.fromEntries(
      Array.from({ length: MAX_COMPOSITION_ENTRIES + 1 }, (_, i) => [`role${i}`, 1]),
    );
    expect(
      roomSettingsSchema.safeParse({ ...DEFAULT_ROOM_SETTINGS, composition: many }).success,
    ).toBe(false);
  });
});
