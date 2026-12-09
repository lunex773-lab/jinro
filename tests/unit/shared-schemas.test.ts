import { describe, expect, it } from "vitest";
import {
  ROOM_CODE_ALPHABET,
  clientMessageSchema,
  createRoomRequestSchema,
  displayNameSchema,
  joinRoomRequestSchema,
  roomCodeSchema,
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
  it("defaults the GM mode", () => {
    expect(createRoomRequestSchema.parse({})).toEqual({ gmMode: "HUMAN_GM" });
  });

  it("rejects unknown keys (no mass assignment)", () => {
    expect(createRoomRequestSchema.safeParse({ gmMode: "AUTO_GM", gmId: "x" }).success).toBe(
      false,
    );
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
    expect(clientMessageSchema.safeParse({ type: "HELLO", lastSequence: -1 }).success).toBe(
      false,
    );
  });
});
