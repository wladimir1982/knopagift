import { isAccessoryAvailability, type ProductKind } from "@knopagift/contracts";
import { Tab, TabList, TabPanel, Tabs, buttonLook } from "@knopagift/ui";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useCallback } from "react";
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
        {KINDS.map((id) => (
          <TabPanel key={id} id={id}>
            <div className="mb-4">
              <Link
                to="/products/new"
                search={{ kind: search.kind }}
                className={buttonLook({ variant: "primary" })}
              >
                {messages.products.create[id]}
              </Link>
            </div>
            <ProductFilters search={search} onChange={change} />
            <ProductList search={search} onReset={() => change(NO_FILTERS)} />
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
