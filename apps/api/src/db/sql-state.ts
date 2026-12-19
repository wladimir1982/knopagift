// PostgreSQL errors the services expect. Letting a constraint decide, instead of checking first, has
// no gap between the check and the write.
import { DatabaseError } from "pg";

export const SqlState = {
  restrictViolation: "23001",
  foreignKeyViolation: "23503",
  uniqueViolation: "23505",
  checkViolation: "23514",
} as const;

/** Drizzle wraps the driver's error; the SQLSTATE is on the cause. */
function sqlStateOf(error: unknown): string | undefined {
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
  return cause instanceof DatabaseError ? cause.code : undefined;
}

/**
 * Runs one statement and throws `problem()` instead when it fails with `state`. The surrounding
 * transaction is aborted by then, so the problem must leave it (and roll it back).
 */
export async function onSqlState<T>(
  statement: PromiseLike<T>,
  state: (typeof SqlState)[keyof typeof SqlState],
  problem: () => Error,
): Promise<T> {
  try {
    return await statement;
  } catch (error) {
    if (sqlStateOf(error) === state) throw problem();
    throw error;
  }
}
