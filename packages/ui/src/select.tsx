"use client";

import type { Ref } from "react";
import {
  Button,
  Select as AriaSelect,
  SelectValue,
  type SelectProps as AriaSelectProps,
} from "react-aria-components";
import { CONTROL, FIELD, FieldFrame, validation, type FieldTexts } from "./field.js";
import { ChevronIcon } from "./icons.js";
import { OptionList, type Option } from "./options.js";

export interface SelectProps<Id extends string>
  extends
    FieldTexts,
    Pick<
      AriaSelectProps<Option<Id>>,
      | "aria-label"
      | "autoFocus"
      | "isDisabled"
      | "name"
      | "onBlur"
      | "onFocus"
      | "onOpenChange"
      | "placeholder"
    > {
  options: readonly Option<Id>[];
  /** `null`: nothing is chosen. */
  value?: Id | null;
  defaultValue?: Id;
  onChange?: (value: Id) => void;
  ref?: Ref<HTMLButtonElement>;
}

/** One choice from a list. When the list is long enough to search in, use `ComboBox`. */
export function Select<Id extends string>({
  label,
  hint,
  error,
  requiredText,
  options,
  onChange,
  ref,
  ...props
}: SelectProps<Id>) {
  return (
    <AriaSelect
      {...props}
      {...validation({ error, requiredText })}
      // The list has no way to choose nothing, so `null` never comes from a person.
      onChange={(value) => value !== null && onChange?.(value as Id)}
      className={`group ${FIELD}`}
    >
      <FieldFrame label={label} hint={hint} error={error} requiredText={requiredText}>
        <Button
          ref={ref}
          className={`${CONTROL} flex cursor-pointer items-center justify-between gap-2 text-start group-data-invalid:border-danger data-disabled:cursor-default`}
        >
          <SelectValue className="min-w-0 wrap-anywhere data-placeholder:text-text-muted" />
          <ChevronIcon />
        </Button>
      </FieldFrame>
      <OptionList options={options} />
    </AriaSelect>
  );
}
