import { describe, expect, it } from "vitest";
import {
  PRESET_RULESET,
  ROLE_IDS,
  applyRuleSettings,
  assignRoles,
  cryptoRandom,
  findAbility,
  isAbilityActive,
  recommendedComposition,
  seededRandom,
  shuffle,
  usageCap,
  validateComposition,
} from "@werewolf-gm/game-engine";

describe("seededRandom", () => {
  it("returns the same sequence for the same seed", () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const xs = Array.from({ length: 20 }, () => a());
    const ys = Array.from({ length: 20 }, () => b());
    expect(xs).toEqual(ys);
    for (const x of xs) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it("returns different sequences for different seeds", () => {
    expect(seededRandom(1)()).not.toBe(seededRandom(2)());
  });
});

describe("cryptoRandom", () => {
  it("returns numbers in [0, 1)", () => {
    const random = cryptoRandom();
    for (let i = 0; i < 100; i++) {
      const x = random();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe("shuffle", () => {
  it("keeps every element and does not modify the input", () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const result = shuffle(seededRandom(7), input);
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect([...result].sort((x, y) => x - y)).toEqual(input);
  });
});

describe("recommendedComposition (P-27)", () => {
  it("returns null below 3 players", () => {
    expect(recommendedComposition(2)).toBeNull();
  });

  it("is a valid composition for 3 to 40 players", () => {
    for (let n = 3; n <= 40; n++) {
      const counts = recommendedComposition(n);
      expect(counts).not.toBeNull();
      expect(validateComposition(PRESET_RULESET, n, counts!)).toEqual([]);
    }
  });

  it("matches the table for 8 and 12 players", () => {
    expect(recommendedComposition(8)).toEqual({
      werewolf: 2,
      seer: 1,
      knight: 1,
      medium: 1,
      villager: 3,
    });
    expect(recommendedComposition(12)).toMatchObject({ werewolf: 3, lover: 2, villager: 2 });
  });
});

describe("validateComposition (P-26)", () => {
  it("rejects a total that does not match the players", () => {
    expect(validateComposition(PRESET_RULESET, 5, { werewolf: 1, villager: 3 })).toContainEqual({
      code: "COUNT_MISMATCH",
      expected: 5,
      actual: 4,
    });
  });

  it("requires at least one werewolf", () => {
    expect(validateComposition(PRESET_RULESET, 4, { villager: 4 })).toContainEqual({
      code: "NO_WEREWOLF",
    });
  });

  it("requires werewolves to be fewer than the others", () => {
    expect(validateComposition(PRESET_RULESET, 4, { werewolf: 2, villager: 2 })).toContainEqual({
      code: "WEREWOLVES_NOT_MINORITY",
    });
  });

  it("counts the madman as a non-werewolf", () => {
    expect(validateComposition(PRESET_RULESET, 3, { werewolf: 1, madman: 1, villager: 1 })).toEqual(
      [],
    );
  });

  it("requires 0 or 2 lovers", () => {
    expect(
      validateComposition(PRESET_RULESET, 5, { werewolf: 1, lover: 1, villager: 3 }),
    ).toContainEqual({ code: "LINKED_PAIR_COUNT", roleId: "lover" });
  });

  it("rejects unknown roles and invalid counts", () => {
    const issues = validateComposition(PRESET_RULESET, 4, {
      werewolf: 1,
      villager: 3,
      ghost: 1,
      seer: -1,
    });
    expect(issues).toContainEqual({ code: "UNKNOWN_ROLE", roleId: "ghost" });
    expect(issues).toContainEqual({ code: "INVALID_COUNT", roleId: "seer" });
  });

  it("rejects fewer than 3 players", () => {
    expect(validateComposition(PRESET_RULESET, 2, { werewolf: 1, villager: 1 })).toContainEqual({
      code: "TOO_FEW_PLAYERS",
    });
  });
});

describe("assignRoles", () => {
  const players = Array.from({ length: 12 }, (_, i) => `p${i}`);
  const counts = recommendedComposition(12)!;

  it("deals exactly the composition", () => {
    const { roles } = assignRoles(PRESET_RULESET, players, counts, seededRandom(3));
    const dealt: Record<string, number> = {};
    for (const roleId of Object.values(roles)) dealt[roleId] = (dealt[roleId] ?? 0) + 1;
    expect(dealt).toEqual(counts);
  });

  it("links the two lovers", () => {
    const { roles, links } = assignRoles(PRESET_RULESET, players, counts, seededRandom(3));
    expect(links).toHaveLength(1);
    const [a, b] = links[0]!;
    expect(roles[a]).toBe(ROLE_IDS.lover);
    expect(roles[b]).toBe(ROLE_IDS.lover);
    expect(a).not.toBe(b);
  });

  it("is reproducible with the same seed", () => {
    expect(assignRoles(PRESET_RULESET, players, counts, seededRandom(9))).toEqual(
      assignRoles(PRESET_RULESET, players, counts, seededRandom(9)),
    );
  });

  it("throws when the composition does not match the players", () => {
    expect(() =>
      assignRoles(PRESET_RULESET, ["a", "b"], { werewolf: 1, villager: 2 }, seededRandom(1)),
    ).toThrow();
  });
});

describe("rules", () => {
  it("applies the knight settings (D-010)", () => {
    const rules = applyRuleSettings(PRESET_RULESET, {
      allowSelfGuard: true,
      allowConsecutiveGuard: false,
    });
    const guard = findAbility(rules, "knight.guard");
    expect(guard.targetConfig.allowSelf).toBe(true);
    expect(guard.targetConfig.allowSameTargetAsPreviousNight).toBe(false);
    // 元のプリセットは変更しない。
    expect(findAbility(PRESET_RULESET, "knight.guard").targetConfig.allowSelf).toBe(false);
  });

  it("disables attack, guard and potions on the first night (D-009 / D-013)", () => {
    for (const id of ["werewolf.attack", "knight.guard", "witch.heal", "witch.poison"]) {
      expect(isAbilityActive(findAbility(PRESET_RULESET, id), { nightNumber: 1 })).toBe(false);
      expect(isAbilityActive(findAbility(PRESET_RULESET, id), { nightNumber: 2 })).toBe(true);
    }
    expect(
      isAbilityActive(findAbility(PRESET_RULESET, "seer.first-night"), { nightNumber: 1 }),
    ).toBe(true);
    expect(
      isAbilityActive(findAbility(PRESET_RULESET, "seer.first-night"), { nightNumber: 2 }),
    ).toBe(false);
  });

  it("limits the witch potions to one use each (D-006)", () => {
    expect(usageCap(findAbility(PRESET_RULESET, "witch.heal"))).toBe(1);
    expect(usageCap(findAbility(PRESET_RULESET, "witch.poison"))).toBe(1);
    expect(usageCap(findAbility(PRESET_RULESET, "werewolf.attack"))).toBeNull();
  });
});
