"use client";

import type { Ref } from "react";
import {
  Button,
  ComboBox as AriaComboBox,
  Group,
  Input,
  type ComboBoxProps as AriaComboBoxProps,
} from "react-aria-components";
import { CONTROL, FIELD, FieldFrame, ICON_BUTTON, validation, type FieldTexts } from "./field.js";
import { ChevronIcon } from "./icons.js";
import { OptionList, type Option } from "./options.js";

export interface ComboBoxProps<Id extends string>
  extends
    FieldTexts,
    Pick<
      AriaComboBoxProps<Option<Id>>,
      | "aria-label"
      | "autoFocus"
      | "inputValue"
      | "isDisabled"
      | "name"
      | "onBlur"
      | "onFocus"
      | "onInputChange"
      | "onOpenChange"
    > {
  options: readonly Option<Id>[];
  /** `null`: nothing is chosen. */
  value?: Id | null;
  defaultValue?: Id;
  /** `null` when the person clears the text. */
  onChange?: (value: Id | null) => void;
  placeholder?: string;
  ref?: Ref<HTMLInputElement>;
}

/** One choice from a long list, found by typing a part of its name in the page's language. */
export function ComboBox<Id extends string>({
  label,
  hint,
  error,
  requiredText,
  options,
  onChange,
  placeholder,
  ref,
  ...props
}: ComboBoxProps<Id>) {
  return (
    <AriaComboBox
      {...props}
      {...validation({ error, requiredText })}
      defaultItems={options}
      onChange={(value) => onChange?.(value as Id | null)}
      className={FIELD}
    >
      <FieldFrame label={label} hint={hint} error={error} requiredText={requiredText}>
        <Group className="flex gap-2">
          <Input ref={ref} placeholder={placeholder} className={CONTROL} />
          <Button className={ICON_BUTTON}>
            <ChevronIcon />
          </Button>
        </Group>
      </FieldFrame>
      <OptionList />
    </AriaComboBox>
  );
}
