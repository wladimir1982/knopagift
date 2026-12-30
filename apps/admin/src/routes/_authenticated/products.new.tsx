import { zodResolver } from "@hookform/resolvers/zod";
import {
  ACCESSORY_AVAILABILITIES,
  AVAILABILITIES,
  CreateProductRequestSchema,
  type CreateProductRequest,
  type ProductKind,
} from "@knopagift/contracts";
import { Button, RadioGroup } from "@knopagift/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useController, useForm, type Control } from "react-hook-form";
import {
  getAdminProductsGetQueryKey,
  getAdminProductsListQueryKey,
  useAdminProductsCreate,
} from "../../api";
import { errorMessage } from "../../auth/errors";
import { Actions } from "../../components/actions";
import { FormTextField } from "../../components/form-text-field";
import { ErrorMessage } from "../../components/messages";
import { PageTitle } from "../../components/page-title";
import { messages } from "../../i18n/messages";
import { kindSearch } from "../../products/list-search";

export const Route = createFileRoute("/_authenticated/products/new")({
  validateSearch: kindSearch,
  component: NewProductPage,
});

const texts = messages.newProduct;

/** What the form holds before validation, when nothing is chosen yet and defaults are not filled in. */
type FormValues = (typeof CreateProductRequestSchema)["_input"];

function NewProductPage() {
  const { kind } = Route.useSearch();
  // Another kind has other availabilities, so it is another form.
  return <NewProductForm key={kind} kind={kind ?? "product"} />;
}

/** The least a draft needs. Everything else is filled in on the product's own page. */
function NewProductForm({ kind }: { kind: ProductKind }) {
  const navigate = Route.useNavigate();
  const queryClient = useQueryClient();
  const form = useForm({
    resolver: zodResolver(CreateProductRequestSchema),
    defaultValues: { kind, translations: { uk: { name: "" } } },
  });
  const { errors } = form.formState;
  const nameErrors = errors.translations?.uk;

  const create = useAdminProductsCreate({
    mutation: {
      onSuccess: async (product) => {
        queryClient.setQueryData(getAdminProductsGetQueryKey(product.id), product);
        void queryClient.invalidateQueries({ queryKey: getAdminProductsListQueryKey() });
        // Back leads to the list, not to a form that would create the product again.
        await navigate({
          to: "/products/$productId",
          params: { productId: product.id },
          replace: true,
        });
      },
    },
  });

  const submit = form.handleSubmit(
    (data) => create.mutate({ data }),
    // A name without letters or digits gives no slug. This form has no such field to focus.
    (invalid) => invalid.translations?.uk?.slug && form.setFocus("translations.uk.name"),
  );

  return (
    <>
      <PageTitle>{texts.title[kind]}</PageTitle>
      <p>{texts.intro}</p>
      <form noValidate onSubmit={(event) => void submit(event)}>
        <FormTextField
          control={form.control}
          name="translations.uk.name"
          label={texts.name}
          error={nameErrors && texts.nameInvalid}
          requiredText={messages.common.required}
          autoComplete="off"
        />
        <AvailabilityField
          control={form.control}
          kind={kind}
          error={errors.availability && texts.availabilityMissing}
        />
        {create.isError && (
          <ErrorMessage key={create.submittedAt}>{errorMessage(create.error)}</ErrorMessage>
        )}
        <div className="mt-6">
          <Actions>
            <Button
              type="submit"
              isPending={create.isPending}
              pendingText={messages.common.pending}
            >
              {texts.submit}
            </Button>
            <Link to="/products" search={{ kind: kind === "product" ? undefined : kind }}>
              {messages.common.cancel}
            </Link>
          </Actions>
        </div>
      </form>
    </>
  );
}

interface AvailabilityFieldProps {
  control: Control<FormValues, unknown, CreateProductRequest>;
  kind: ProductKind;
  error: string | undefined;
}

/** A component of its own, after the name: the form focuses the first wrong field it knows. */
function AvailabilityField({ control, kind, error }: AvailabilityFieldProps) {
  const {
    field: { ref, name, value, onChange, onBlur },
  } = useController({ control, name: "availability" });
  const options = kind === "accessory" ? ACCESSORY_AVAILABILITIES : AVAILABILITIES;
  return (
    <RadioGroup
      label={texts.availability}
      options={options.map((id) => ({ id, label: messages.availabilities[id] }))}
      name={name}
      value={value ?? null}
      onChange={onChange}
      onBlur={onBlur}
      ref={ref}
      error={error}
      requiredText={messages.common.required}
    />
  );
}
