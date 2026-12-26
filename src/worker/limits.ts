export const SPACE_DAILY = 60;
export const OVERALL_DAILY = 1500;

async function take(db: D1Database, day: string, id: string, cap: number): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO usage (day, space_id, count) VALUES (?, ?, 1)
       ON CONFLICT (day, space_id) DO UPDATE SET count = count + 1 WHERE count < ?
       RETURNING count`,
    )
    .bind(day, id, cap)
    .first();
  return row !== null;
}

/** Counts one AI call. False means a daily cap is reached and the call must not be made. */
export async function useQuota(db: D1Database, spaceId: string, now: number): Promise<boolean> {
  const day = new Date(now).toISOString().slice(0, 10);
  return (await take(db, day, spaceId, SPACE_DAILY)) && (await take(db, day, '*', OVERALL_DAILY));
}
