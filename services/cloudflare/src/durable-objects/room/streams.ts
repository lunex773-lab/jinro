import type {
  GameEventEnvelope,
  ServerEvent,
  ServerEventPayloads,
  ServerEventType,
} from "@werewolf-gm/shared";

/**
 * 受信者ごとのイベントストリーム。
 *
 * - 1 つの内部イベントを、受信者ごとに投影（projection）してから保存・配信する。
 *   投影関数が null を返した受信者には何も送らない（存在も知らせない）。
 * - sequence は受信者ごとの連番。全体の通し番号にすると、番号の欠けから
 *   他人宛ての秘密イベントの存在が分かってしまう（UNAS 第10章）。
 * - 保存しておくことで、再接続時に差分を返せる（v1.0.0 15.1）。
 */
export interface Delivery {
  streamKey: string;
  event: ServerEvent;
}

export type Projection<K extends ServerEventType> = (
  streamKey: string,
) => ServerEventPayloads[K] | null;

export function appendEvent<K extends ServerEventType>(
  storage: DurableObjectStorage,
  params: {
    roomId: string;
    phaseVersion: number;
    now: number;
    eventType: K;
    recipients: readonly string[];
    project: Projection<K>;
  },
): Delivery[] {
  const deliveries: Delivery[] = [];
  const eventId = crypto.randomUUID();
  const timestamp = new Date(params.now).toISOString();
  for (const streamKey of params.recipients) {
    const payload = params.project(streamKey);
    if (payload === null) continue;
    const sequence = lastSequence(storage, streamKey) + 1;
    const envelope: GameEventEnvelope<K, ServerEventPayloads[K]> = {
      eventId,
      roomId: params.roomId,
      eventType: params.eventType,
      sequence,
      phaseVersion: params.phaseVersion,
      timestamp,
      payload,
    };
    storage.sql.exec(
      `INSERT INTO streams (stream_key, seq, envelope) VALUES (?, ?, ?)`,
      streamKey,
      sequence,
      JSON.stringify(envelope),
    );
    deliveries.push({ streamKey, event: envelope as ServerEvent });
  }
  return deliveries;
}

export function lastSequence(storage: DurableObjectStorage, streamKey: string): number {
  return (
    storage.sql
      .exec<{ seq: number | null }>(
        `SELECT MAX(seq) AS seq FROM streams WHERE stream_key = ?`,
        streamKey,
      )
      .one().seq ?? 0
  );
}

/** 再接続時の差分。多すぎる場合は新しい方から limit 件（状態はスナップショットで復元する）。 */
export function eventsAfter(
  storage: DurableObjectStorage,
  streamKey: string,
  afterSequence: number,
  limit: number,
): ServerEvent[] {
  return storage.sql
    .exec<{ envelope: string }>(
      `SELECT envelope FROM (
         SELECT seq, envelope FROM streams WHERE stream_key = ? AND seq > ? ORDER BY seq DESC LIMIT ?
       ) ORDER BY seq ASC`,
      streamKey,
      afterSequence,
      limit,
    )
    .toArray()
    .map((r) => JSON.parse(r.envelope) as ServerEvent);
}
