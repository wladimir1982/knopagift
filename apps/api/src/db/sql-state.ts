// PostgreSQL errors the services expect. Letting a constraint decide, instead of checking first, has
// no gap between the check and the write.
import { DatabaseError } from "pg";

export const SqlState = {
  restrictViolation: "23001",
  foreignKeyViolation: "23503",
  uniqueViolation: "23505",
  checkViolation: "23514",
} as const;

/** Drizzle wraps the driver's error; the SQLSTATE and the constraint are on the cause. */
function databaseErrorOf(error: unknown): DatabaseError | undefined {
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
  return cause instanceof DatabaseError ? cause : undefined;
}

/**
 * Runs one statement and throws `problem()` instead when it fails with `state`. The surrounding
 * transaction is aborted by then, so the problem must leave it (and roll it back). `problem` gets the
 * name of the constraint, for a statement that several of them can refuse.
 */
export async function onSqlState<T>(
  statement: PromiseLike<T>,
  state: (typeof SqlState)[keyof typeof SqlState],
  problem: (constraint: string | undefined) => Error,
): Promise<T> {
  try {
    return await statement;
  } catch (error) {
    const cause = databaseErrorOf(error);
    if (cause?.code === state) throw problem(cause.constraint);
    throw error;
  }
}
