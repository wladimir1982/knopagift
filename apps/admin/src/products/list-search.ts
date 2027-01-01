// What the product list shows, kept in the URL (ADR-0003): Back, a reload or a link opens the same
// list. Part of the route tree, so it is start-up code: no Zod here.
import {
  AdminProductsListAvailability,
  AdminProductsListKind,
  AdminProductsListStatus,
} from "../api";

/** Without a `kind` the list shows products, without a `status` everything but the archive. */
export interface ProductListSearch {
  kind?: AdminProductsListKind | undefined;
  search?: string | undefined;
  status?: AdminProductsListStatus | undefined;
  category?: string | undefined;
  availability?: AdminProductsListAvailability | undefined;
  page?: number | undefined;
}

/** The longest search the API accepts. */
export const MAX_SEARCH_LENGTH = 100;
const MAX_PAGE = 100_000;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function oneOf<T extends string>(values: Record<string, T>, value: unknown): T | undefined {
  return Object.values(values).find((known) => known === value);
}

/** The router reads `?search=100` typed by hand as a number. */
function textOf(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  return String(value).trim().slice(0, MAX_SEARCH_LENGTH) || undefined;
}

function pageOf(value: unknown): number | undefined {
  const known = typeof value === "number" && Number.isInteger(value);
  return known && value > 1 && value <= MAX_PAGE ? value : undefined;
}

export function kindSearch(raw: Record<string, unknown>): Pick<ProductListSearch, "kind"> {
  const kind = oneOf(AdminProductsListKind, raw.kind);
  return { kind: kind === "product" ? undefined : kind };
}

/**
 * `validateSearch` of the list. The router merges the result over the raw search, so a value that
 * makes no sense is overwritten with undefined, not left out.
 */
export function productListSearch(raw: Record<string, unknown>): ProductListSearch {
  const { kind } = kindSearch(raw);
  const { in_stock, made_to_order } = AdminProductsListAvailability;
  // As ACCESSORY_AVAILABILITIES of the contracts, which would bring Zod; a test compares them.
  const availabilities: Record<string, AdminProductsListAvailability> =
    kind === "accessory" ? { in_stock, made_to_order } : AdminProductsListAvailability;
  return {
    kind,
    search: textOf(raw.search),
    status: oneOf(AdminProductsListStatus, raw.status),
    category:
      typeof raw.category === "string" && UUID.test(raw.category) ? raw.category : undefined,
    availability: oneOf(availabilities, raw.availability),
    page: pageOf(raw.page),
  };
}

/** The filters behind the button, without the search field, which is always visible. */
export function countFilters({ status, category, availability }: ProductListSearch): number {
  return [status, category, availability].filter((value) => value !== undefined).length;
}
