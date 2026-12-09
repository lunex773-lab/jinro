/** GM方式（v1.0.0 5.1）。 */
export const GM_MODES = ["HUMAN_GM", "AUTO_GM", "HYBRID_GM"] as const;

export type GmMode = (typeof GM_MODES)[number];
