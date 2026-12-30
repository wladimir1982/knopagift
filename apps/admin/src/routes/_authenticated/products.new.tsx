import { createFileRoute } from "@tanstack/react-router";
import { NewProductForm } from "../../components/new-product-form";
import { kindSearch } from "../../products/list-search";

export const Route = createFileRoute("/_authenticated/products/new")({
  validateSearch: kindSearch,
  component: NewProductPage,
});

function NewProductPage() {
  const { kind } = Route.useSearch();
  // Another kind has other availabilities, so it is another form.
  return <NewProductForm key={kind} kind={kind ?? "product"} />;
}
