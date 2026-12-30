import { Link, createFileRoute } from "@tanstack/react-router";
import { ApiError, useAdminProductsGet, type AdminProductDtoOutput } from "../../api";
import { LoadError } from "../../components/load-error";
import { PageTitle } from "../../components/page-title";
import { NoUkrainianBadge, StatusBadge } from "../../components/product-labels";
import { NotFound, Pending } from "../../components/route-states";
import { messages } from "../../i18n/messages";
import { isOutOfStock, priceText, productName, stockText } from "../../products/texts";

export const Route = createFileRoute("/_authenticated/products/$productId")({
  component: ProductPage,
});

/** A placeholder with the basics: #79 replaces it with the full form. */
function ProductPage() {
  const { productId } = Route.useParams();
  const { data, error, isFetching, refetch } = useAdminProductsGet(productId);

  if (data) return <ProductSummary product={data} />;
  // 400: the address holds something that is not an id at all.
  if (error instanceof ApiError && (error.status === 404 || error.status === 400)) {
    return <NotFound />;
  }
  if (error) {
    return (
      <>
        <PageTitle>{messages.common.loadFailedTitle}</PageTitle>
        <LoadError error={error} isRetrying={isFetching} onRetry={() => void refetch()} />
      </>
    );
  }
  return <Pending />;
}

function ProductSummary({ product }: { product: AdminProductDtoOutput }) {
  const { translations, kind, variants } = product;
  const name = productName({
    uk: translations.uk?.name,
    pl: translations.pl?.name,
    en: translations.en?.name,
  });
  return (
    <>
      <PageTitle>{name.text}</PageTitle>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <StatusBadge status={product.status} />
        <NoUkrainianBadge name={name} />
        <span>{priceText(variants)}</span>
        <span className="text-text-muted">{stockText(product)}</span>
      </div>
      {isOutOfStock(product) && <p>{messages.product.stockHint}</p>}
      <p>{messages.product.formComesLater}</p>
      <Link
        to="/products"
        search={{ kind: kind === "product" ? undefined : kind }}
        className="inline-flex min-h-target items-center"
      >
        {messages.product.backToList[kind]}
      </Link>
    </>
  );
}
