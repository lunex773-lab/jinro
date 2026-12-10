import { afterEach, describe, expect, it, vi } from "vitest";
import { NIGHT_MESSAGE_PADDED_LENGTH, clientMessageSchema } from "@werewolf-gm/shared";
import {
  CommandClient,
  encodeCommand,
  newCommandId,
} from "../../apps/web/src/features/online/commands";

const ID = "8f14e45f-ceea-467f-a0e6-8b5b2f0e1d2c";

describe("encodeCommand (P-36 / P-42)", () => {
  it("pads every night action to the same length, whatever it contains", () => {
    const messages = [
      encodeCommand(
        {
          type: "PLAYER_ACTION",
          action: { type: "ABILITY", abilityId: "werewolf.attack", targetIds: ["p_abcdef"] },
        },
        ID,
        7,
      ),
      encodeCommand(
        { type: "PLAYER_ACTION", action: { type: "DUMMY", answer: { type: "CONFIRM" } } },
        ID,
        7,
      ),
      encodeCommand(
        {
          type: "PLAYER_ACTION",
          action: { type: "DUMMY", answer: { type: "PATTERN", sequence: [1, 2, 3, 4] } },
        },
        ID,
        123,
      ),
      encodeCommand({ type: "PLAYER_CANCEL_ACTION", abilityId: "seer.divine" }, ID, 7),
    ];
    for (const text of messages) {
      expect(text.length).toBe(NIGHT_MESSAGE_PADDED_LENGTH);
      expect(clientMessageSchema.safeParse(JSON.parse(text)).success).toBe(true);
    }
  });

  it("does not pad other commands", () => {
    const text = encodeCommand({ type: "PLAYER_VOTE", targetId: null }, ID, 3);
    expect(JSON.parse(text)).toEqual({
      type: "PLAYER_VOTE",
      targetId: null,
      commandId: ID,
      phaseVersion: 3,
    });
  });

  it("makes valid UUIDs", () => {
    expect(
      clientMessageSchema.safeParse({
        type: "PLAYER_READY",
        commandId: newCommandId(),
        phaseVersion: 1,
      }).success,
    ).toBe(true);
  });
});

describe("CommandClient", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("matches replies by command ID and ignores other messages", async () => {
    const sent: string[] = [];
    const client = new CommandClient();
    client.attach((text) => {
      sent.push(text);
      return true;
    });
    const first = client.run({ type: "PLAYER_READY" }, 2);
    const second = client.run({ type: "PLAYER_END_DAY", agree: true }, 2);
    const [a, b] = sent.map((t) => (JSON.parse(t) as { commandId: string }).commandId);
    expect(client.handle({ type: "ERROR", code: "FORBIDDEN", message: "x", commandId: b! })).toBe(
      true,
    );
    expect(client.handle({ type: "ACK", commandId: a! })).toBe(true);
    expect(client.handle({ type: "ERROR", code: "BAD_REQUEST", message: "x" })).toBe(false);
    expect(await first).toEqual({ ok: true });
    expect(await second).toEqual({ ok: false, code: "FORBIDDEN" });
  });

  it("sends unanswered commands again with the same ID after reconnecting", async () => {
    const client = new CommandClient();
    const pending = client.run({ type: "PLAYER_VOTE", targetId: "p_1" }, 4); // 切断中
    const sent: string[] = [];
    client.attach((text) => {
      sent.push(text);
      return true;
    });
    client.resendPending();
    client.resendPending();
    expect(sent).toHaveLength(2);
    expect(sent[0]).toBe(sent[1]);
    const { commandId } = JSON.parse(sent[0]!) as { commandId: string };
    client.handle({ type: "ACK", commandId });
    expect(await pending).toEqual({ ok: true });
    client.resendPending();
    expect(sent).toHaveLength(2);
  });

  it("gives up after a while without a reply", async () => {
    vi.useFakeTimers();
    const client = new CommandClient();
    const pending = client.run({ type: "PLAYER_READY" }, 1);
    vi.advanceTimersByTime(10_000);
    expect(await pending).toEqual({ ok: false, code: "NETWORK_ERROR" });
  });
});
