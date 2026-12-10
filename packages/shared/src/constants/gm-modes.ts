/** GM方式（v1.0.0 5.1）。 */
export const GM_MODES = ["HUMAN_GM", "AUTO_GM", "HYBRID_GM"] as const;

export type GmMode = (typeof GM_MODES)[number];

/**
 * 今遊べる GM 方式（D-033）。Phase 4 は AUTO_GM だけ。HUMAN_GM・HYBRID_GM は Phase 5 で追加する。
 * これ以外の方式ではルームを作れない。
 */
export const AVAILABLE_GM_MODES = ["AUTO_GM"] as const satisfies readonly GmMode[];

export function isAvailableGmMode(mode: GmMode): boolean {
  return (AVAILABLE_GM_MODES as readonly GmMode[]).includes(mode);
}
