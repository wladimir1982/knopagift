// Rules every admin edit of the catalog shares: versions (#54) and display order.
import { HttpStatus } from "@nestjs/common";
import { ProblemException } from "../http/problem";

/**
 * Returns the row locked for an update, or refuses it: 404 when there is none, 409 when it changed
 * since the version the client edited.
 */
export function requireVersion<T extends { version: number }>(
  row: T | undefined,
  version: number,
): T {
  const found = requireFound(row);
  if (found.version !== version) {
    throw new ProblemException(HttpStatus.CONFLICT, "stale_version");
  }
  return found;
}

export function requireFound<T>(row: T | undefined): T {
  if (row === undefined) throw new ProblemException(HttpStatus.NOT_FOUND, "not_found");
  return row;
}

/**
 * The rows whose position changes when the list is put in the order of `ids`. The order must name
 * every current row exactly once; otherwise the client's list is outdated.
 */
export function reorder(
  current: readonly { id: string; position: number }[],
  ids: readonly string[],
): { id: string; position: number }[] {
  const positions = new Map(ids.map((id, position) => [id, position]));
  if (
    positions.size !== ids.length ||
    ids.length !== current.length ||
    !current.every((row) => positions.has(row.id))
  ) {
    throw new ProblemException(HttpStatus.CONFLICT, "order_outdated");
  }
  return ids
    .map((id, position) => ({ id, position }))
    .filter(({ id, position }) =>
      current.some((row) => row.id === id && row.position !== position),
    );
}

/** Optional texts are stored as NULL, never as an empty string; undefined means "no change". */
export function emptyToNull(value: string | null | undefined): string | null | undefined {
  return value === "" ? null : value;
}
