import type { AdminProductListItem } from "@knopagift/contracts";
import { Button, buttonLook } from "@knopagift/ui";
import { keepPreviousData } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef } from "react";
import { useAdminProductsList } from "../api";
import { format } from "../i18n/format";
import { messages } from "../i18n/messages";
import { countFilters, type ProductListSearch } from "../products/list-search";
import { priceText, productName, stockText } from "../products/texts";
import { LoadError } from "./load-error";
import { NoUkrainianBadge, StatusBadge } from "./product-labels";

const texts = messages.products;

interface ProductListProps {
  search: ProductListSearch;
  /** Turns the search and every filter off. */
  onReset: () => void;
}

/** One page of products or accessories. */
export function ProductList({ search, onReset }: ProductListProps) {
  const { kind = "product", category, page = 1, ...filters } = search;
  const { data, error, isFetching, isPlaceholderData, refetch } = useAdminProductsList(
    { ...filters, kind, categoryId: category, page },
    // The old list stays until the new one arrives, so typing in the search does not make it blink.
    { query: { placeholderData: keepPreviousData } },
  );
  /** Takes the focus when the button that was pressed goes away with the old page. */
  const summary = useRef<HTMLParagraphElement>(null);
  const focusSummary = () => summary.current?.focus();

  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  const filtered = Boolean(search.search) || countFilters(search) > 0;

  return (
    <>
      <div className="my-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <p ref={summary} role="status" tabIndex={-1} className="my-0 text-sm text-text-muted">
          {data ? summaryText(data.total, data.page, pages) : !error && messages.common.loading}
        </p>
        {filtered && (
          <Button
            variant="secondary"
            onPress={() => {
              onReset();
              focusSummary();
            }}
          >
            {texts.resetFilters}
          </Button>
        )}
      </div>
      {error && (
        <LoadError
          error={error}
          isRetrying={isFetching}
          onRetry={() => {
            focusSummary();
            void refetch();
          }}
        />
      )}
      {data && (
        <div aria-busy={isPlaceholderData} className={isPlaceholderData ? "opacity-60" : ""}>
          {data.items.length > 0 && (
            <ul className="border-t border-border">
              {data.items.map((product) => (
                <ProductRow key={product.id} product={product} />
              ))}
            </ul>
          )}
          {data.total === 0 && !filtered && (
            <>
              <p>{texts.empty[kind]}</p>
              <p className="text-text-muted">{texts.archiveHint}</p>
            </>
          )}
          {data.total === 0 && filtered && <p>{texts.nothingFound}</p>}
          {data.total > 0 && data.items.length === 0 && <p>{texts.noSuchPage}</p>}
          <Pages page={data.page} pages={pages} onOpen={focusSummary} />
        </div>
      )}
    </>
  );
}

function summaryText(total: number, page: number, pages: number): string {
  const found = format(texts.found, { total: String(total) });
  if (pages === 1) return found;
  return `${found} ${format(texts.page, { page: String(page), pages: String(pages) })}`;
}

function ProductRow({ product }: { product: AdminProductListItem }) {
  const name = productName(product.names);
  return (
    <li className="relative flex gap-3 border-b border-border py-3">
      <Thumbnail thumbnail={product.thumbnail} />
      <div className="flex min-w-0 grow flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          {/* The link covers the whole row, but only the name is read as its text. */}
          <Link
            to="/products/$productId"
            params={{ productId: product.id }}
            lang={name.locale}
            className="min-w-0 font-semibold text-text no-underline after:absolute after:inset-0"
          >
            {name.text}
          </Link>
          <NoUkrainianBadge name={name} />
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <StatusBadge status={product.status} />
          <span>{priceText(product.variants)}</span>
          <span className="text-text-muted">{stockText(product)}</span>
        </div>
      </div>
    </li>
  );
}

/** The box has its size before the picture loads, so the list does not jump. */
function Thumbnail({ thumbnail }: Pick<AdminProductListItem, "thumbnail">) {
  const box = "size-thumbnail shrink-0 rounded-control";
  if (!thumbnail) return <div className={`${box} border border-border bg-highlight`} />;
  const { url, width, height, dominantColor } = thumbnail;
  return (
    <img
      src={url}
      width={width}
      height={height}
      // The name is next to it.
      alt=""
      loading="lazy"
      decoding="async"
      className={`${box} bg-highlight object-cover`}
      style={dominantColor ? { backgroundColor: dominantColor } : undefined}
    />
  );
}

interface PagesProps {
  page: number;
  pages: number;
  onOpen: () => void;
}

function Pages({ page, pages, onOpen }: PagesProps) {
  // A page after the last one, from an old link, leads back to the last.
  const previous = Math.min(page - 1, pages);
  if (previous < 1 && page >= pages) return null;
  const link = (target: number, label: string) => (
    <Link
      from="/products/"
      to="/products"
      search={(current) => ({ ...current, page: target > 1 ? target : undefined })}
      // The focus moves to the summary above the list, and the page scrolls with it.
      resetScroll={false}
      onClick={onOpen}
      className={buttonLook({ variant: "secondary" })}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label={texts.pagesLabel} className="mt-4 flex flex-wrap gap-3">
      {previous >= 1 && link(previous, texts.previousPage)}
      {page < pages && link(page + 1, texts.nextPage)}
    </nav>
  );
}
