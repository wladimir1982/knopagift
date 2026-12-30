import {
  ACCESSORY_AVAILABILITIES,
  AVAILABILITIES,
  PRODUCT_STATUSES,
  type AdminCategory,
} from "@knopagift/contracts";
import { Button, Select, TextField, type Option } from "@knopagift/ui";
import { useCallback, useEffect, useId, useState } from "react";
import { useAdminCategoriesList } from "../api";
import { format } from "../i18n/format";
import { messages } from "../i18n/messages";
import { MAX_SEARCH_LENGTH, countFilters, type ProductListSearch } from "../products/list-search";
import { productName } from "../products/texts";

const SEARCH_DELAY_MS = 300;
/** The option of a filter that is off: a list cannot choose "nothing". */
const ALL = "all";
const texts = messages.products.filters;

interface FiltersProps {
  search: ProductListSearch;
  /** Another number empties the search field, also when its text is not in the URL yet. */
  resets: number;
  /** `replace`: without a new step for the Back button. */
  onChange: (patch: ProductListSearch, options?: { replace: boolean }) => void;
}

/** On a phone the filters are behind a button that says how many are on; wider screens show them. */
export function ProductFilters({ search, resets, onChange }: FiltersProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const active = countFilters(search);
  // Stable: another function would start the pause of the search field again.
  const onSearch = useCallback(
    (value: string) => onChange({ search: value || undefined }, { replace: true }),
    [onChange],
  );
  const availabilities = search.kind === "accessory" ? ACCESSORY_AVAILABILITIES : AVAILABILITIES;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        <SearchField key={resets} value={search.search ?? ""} onSearch={onSearch} />
        <div className="sm:hidden">
          <Button
            variant="secondary"
            aria-expanded={open}
            aria-controls={panelId}
            onPress={() => setOpen(!open)}
          >
            {active ? format(texts.openWithCount, { count: String(active) }) : texts.open}
          </Button>
        </div>
      </div>
      <div id={panelId} className={`${open ? "grid" : "hidden"} gap-4 sm:grid sm:grid-cols-3`}>
        <Filter
          label={texts.status}
          all={texts.anyStatus}
          options={PRODUCT_STATUSES.map((id) => ({ id, label: texts.statuses[id] }))}
          value={search.status}
          onChange={(status) => onChange({ status })}
        />
        <CategoryFilter value={search.category} onChange={(category) => onChange({ category })} />
        <Filter
          label={texts.availability}
          all={texts.anyAvailability}
          options={availabilities.map((id) => ({ id, label: messages.availabilities[id] }))}
          value={search.availability}
          onChange={(availability) => onChange({ availability })}
        />
      </div>
    </div>
  );
}

/** Tells the page what is typed after a pause, and shows what the URL says when it changes by itself. */
function SearchField({ value, onSearch }: { value: string; onSearch: (value: string) => void }) {
  const [text, setText] = useState(value);
  const [previous, setPrevious] = useState(value);
  const [sent, setSent] = useState(value);

  if (value !== previous) {
    setPrevious(value);
    // Not our own change coming back: Back, Forward or a reset. While typing goes on it must stay.
    if (value !== sent) {
      setSent(value);
      setText(value);
    }
  }

  const typed = text.trim();
  useEffect(() => {
    if (typed === sent) return;
    const timer = setTimeout(() => {
      setSent(typed);
      onSearch(typed);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed, sent, onSearch]);

  return (
    <TextField
      type="search"
      label={texts.search}
      value={text}
      onChange={setText}
      onKeyDown={({ key }) => {
        if (key !== "Enter" || typed === sent) return;
        setSent(typed);
        onSearch(typed);
      }}
      maxLength={MAX_SEARCH_LENGTH}
      autoComplete="off"
      enterKeyHint="search"
    />
  );
}

interface FilterProps<Id extends string> {
  label: string;
  /** The text of the choice that turns the filter off. */
  all: string;
  options: readonly Option<Id>[];
  value: Id | undefined;
  onChange: (value: Id | undefined) => void;
  hint?: string | undefined;
}

function Filter<Id extends string>({
  label,
  all,
  options,
  value,
  onChange,
  hint,
}: FilterProps<Id>) {
  return (
    <Select<Id | typeof ALL>
      label={label}
      hint={hint}
      options={[{ id: ALL, label: all }, ...options]}
      value={value ?? ALL}
      onChange={(id) => onChange(id === ALL ? undefined : id)}
    />
  );
}

function CategoryFilter({ value, onChange }: Pick<FilterProps<string>, "value" | "onChange">) {
  const { data, isError } = useAdminCategoriesList();
  const options = categoryOptions(data?.items ?? []);
  // From the URL: not loaded yet, or deleted since. The filter is on, so it must not look empty.
  if (value && !options.some(({ id }) => id === value)) {
    options.push({ id: value, label: data ? texts.unknownCategory : texts.chosenCategory });
  }
  return (
    <Filter
      label={texts.category}
      all={texts.anyCategory}
      options={options}
      value={value}
      onChange={onChange}
      hint={isError ? texts.categoriesFailed : undefined}
    />
  );
}

/** Every category followed by its subcategories, which are named with their parent. */
function categoryOptions(categories: readonly AdminCategory[]): Option[] {
  const nameOf = ({ translations }: AdminCategory) =>
    productName({
      uk: translations.uk?.name,
      pl: translations.pl?.name,
      en: translations.en?.name,
    }).text;
  const childrenOf = (parentId: string | null) =>
    categories.filter((category) => category.parentId === parentId);
  return childrenOf(null).flatMap((parent) => [
    { id: parent.id, label: nameOf(parent) },
    ...childrenOf(parent.id).map((child) => ({
      id: child.id,
      label: `${nameOf(parent)} / ${nameOf(child)}`,
    })),
  ]);
}
