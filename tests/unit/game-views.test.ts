import { describe, expect, it } from "vitest";
import {
  PADDING_BLOCK_BYTES,
  changedStreams,
  padFor,
  paddingTarget,
  type RenderedView,
} from "../../services/cloudflare/src/durable-objects/room/game-views";

function view(json: string): RenderedView {
  return { value: null, json };
}

const bytes = (text: string) => new TextEncoder().encode(text).length;

describe("game view padding (P-42)", () => {
  it("pads every recipient to the same multiple of 1KB, counting UTF-8 bytes", () => {
    const views = new Map([
      ["a", view(JSON.stringify({ name: "人狼".repeat(100) }))],
      ["b", view(JSON.stringify({ name: "x" }))],
      ["c", view("null")],
    ]);
    const target = paddingTarget(views);
    expect(target % PADDING_BLOCK_BYTES).toBe(0);
    for (const v of views.values()) {
      const payload = JSON.stringify({
        game: JSON.parse(v.json) as unknown,
        pad: padFor(v, target),
      });
      expect(bytes(payload)).toBe(target);
    }
  });

  it("rounds up when the longest payload is exactly at a block boundary", () => {
    const filler = "y".repeat(PADDING_BLOCK_BYTES - bytes('{"game":""}') - 9);
    const exact = view(JSON.stringify(filler));
    const target = paddingTarget(new Map([["a", exact]]));
    expect(target).toBe(PADDING_BLOCK_BYTES);
    expect(padFor(exact, target)).toBe("");
  });
});

describe("changedStreams (P-35)", () => {
  it("lists only recipients whose view changed or who are new", () => {
    const before = new Map([
      ["a", view("1")],
      ["b", view("2")],
    ]);
    const after = new Map([
      ["a", view("1")],
      ["b", view("3")],
      ["c", view("1")],
    ]);
    expect(changedStreams(before, after)).toEqual(["b", "c"]);
  });
});
