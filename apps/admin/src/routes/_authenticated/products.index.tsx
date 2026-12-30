import { isAccessoryAvailability, type ProductKind } from "@knopagift/contracts";
import { Tab, TabList, TabPanel, Tabs, buttonLook } from "@knopagift/ui";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import { PageTitle } from "../../components/page-title";
import { ProductFilters } from "../../components/product-filters";
import { ProductList } from "../../components/product-list";
import { messages } from "../../i18n/messages";
import { productListSearch, type ProductListSearch } from "../../products/list-search";

export const Route = createFileRoute("/_authenticated/products/")({
  validateSearch: productListSearch,
  component: ProductsPage,
});

const KINDS = ["product", "accessory"] as const satisfies readonly ProductKind[];

function ProductsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const kind = search.kind ?? "product";

  /** Another filter starts from the first page; the page does not scroll away from the filters. */
  const change = useCallback(
    (patch: ProductListSearch, options?: { replace: boolean }) =>
      void navigate({
        search: (current) => ({ ...current, page: undefined, ...patch }),
        resetScroll: false,
        ...options,
      }),
    [navigate],
  );

  /** Counts resets: new filters also forget a search that is typed but not sent yet. */
  const [resets, setResets] = useState(0);
  const reset = () => {
    setResets(resets + 1);
    change(NO_FILTERS);
  };

  const openKind = (next: ProductKind) => {
    const { availability } = search;
    // An accessory is never one of a kind or on request: such a filter would find nothing.
    const fits = next === "product" || !availability || isAccessoryAvailability(availability);
    change({
      kind: next === "product" ? undefined : next,
      availability: fits ? availability : undefined,
    });
  };

  return (
    <>
      <PageTitle>{messages.products.title}</PageTitle>
      <Tabs selectedKey={kind} onSelectionChange={(key) => openKind(key as ProductKind)}>
        <TabList aria-label={messages.products.kindsLabel}>
          {KINDS.map((id) => (
            <Tab key={id} id={id}>
              {messages.products.kinds[id]}
            </Tab>
          ))}
        </TabList>
        {/* Outside the panels: another tab keeps what is typed and the open filters. */}
        <div>
          <Link to="/products/new" search={{ kind: search.kind }} className={buttonLook()}>
            {messages.products.create[kind]}
          </Link>
        </div>
        <ProductFilters key={resets} search={search} onChange={change} />
        {KINDS.map((id) => (
          <TabPanel key={id} id={id}>
            <ProductList search={search} onReset={reset} />
          </TabPanel>
        ))}
      </Tabs>
    </>
  );
}

const NO_FILTERS: ProductListSearch = {
  search: undefined,
  status: undefined,
  category: undefined,
  availability: undefined,
};
