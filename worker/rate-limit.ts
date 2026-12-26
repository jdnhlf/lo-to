type RateLimitRow = {
  window_start: number;
  count: number;
};

type RateLimitResult =
  { limited: false } | { limited: true; retryAfterSeconds: number };

const RATE_WINDOW_MS = 60_000;

export class RateLimiter {
  static ensureSchema(sql: SqlStorage): void {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS rate_limits (" +
        "bucket TEXT PRIMARY KEY, " +
        "window_start INTEGER NOT NULL, " +
        "count INTEGER NOT NULL)",
    );
  }

  static check(
    sql: SqlStorage,
    bucket: string,
    limit: number,
  ): RateLimitResult {
    const now = Date.now();
    const windowStart = now - (now % RATE_WINDOW_MS);
    const row = sql
      .exec<RateLimitRow>(
        "SELECT window_start, count FROM rate_limits WHERE bucket = ?",
        bucket,
      )
      .toArray()[0];

    if (!row || row.window_start !== windowStart) {
      sql.exec(
        "INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1) " +
          "ON CONFLICT(bucket) DO UPDATE SET " +
          "window_start = excluded.window_start, count = 1",
        bucket,
        windowStart,
      );
      return { limited: false };
    }

    if (row.count >= limit) {
      return {
        limited: true,
        retryAfterSeconds: Math.ceil(
          (windowStart + RATE_WINDOW_MS - now) / 1000,
        ),
      };
    }

    sql.exec(
      "UPDATE rate_limits SET count = count + 1 WHERE bucket = ?",
      bucket,
    );
    return { limited: false };
  }

  static clientIp(request: Request): string {
    const header = request.headers.get("CF-Connecting-IP")?.trim();
    return header ? header : "local";
  }
}
