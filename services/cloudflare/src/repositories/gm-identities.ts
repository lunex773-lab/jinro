export interface GmIdentityRow {
  id: string;
  created_at: number;
}

export async function insertGmIdentity(
  db: D1Database,
  params: { id: string; tokenHash: string; now: number },
): Promise<void> {
  await db
    .prepare(`INSERT INTO gm_identities (id, token_hash, created_at) VALUES (?, ?, ?)`)
    .bind(params.id, params.tokenHash, params.now)
    .run();
}

export async function findGmIdentityByTokenHash(
  db: D1Database,
  tokenHash: string,
): Promise<GmIdentityRow | null> {
  return db
    .prepare(`SELECT id, created_at FROM gm_identities WHERE token_hash = ? AND revoked_at IS NULL`)
    .bind(tokenHash)
    .first<GmIdentityRow>();
}
