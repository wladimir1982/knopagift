"use client";

import type { Ref } from "react";
import {
  Radio,
  RadioGroup as AriaRadioGroup,
  type RadioGroupProps as AriaRadioGroupProps,
} from "react-aria-components";
import { FIELD, FieldFrame, LABEL_FOCUS, validation, type FieldTexts } from "./field.js";

export interface RadioOption<Id extends string> {
  id: Id;
  label: string;
  isDisabled?: boolean;
}

export interface RadioGroupProps<Id extends string>
  extends
    FieldTexts,
    Omit<
      AriaRadioGroupProps,
      | "children"
      | "className"
      | "style"
      | "render"
      | "isInvalid"
      | "isRequired"
      | "validate"
      | "validationBehavior"
      | "value"
      | "defaultValue"
      | "onChange"
      | "ref"
    > {
  options: readonly RadioOption<Id>[];
  /** `null`: nothing is chosen yet. */
  value?: Id | null;
  defaultValue?: Id;
  onChange?: (value: Id) => void;
  /** The first option, so that a form can focus the group when nothing is chosen. */
  ref?: Ref<HTMLInputElement>;
}

/** One choice of a few, all visible. For longer lists use `Select` or `ComboBox`. */
export function RadioGroup<Id extends string>({
  label,
  hint,
  error,
  requiredText,
  options,
  onChange,
  ref,
  ...props
}: RadioGroupProps<Id>) {
  return (
    <AriaRadioGroup
      {...props}
      {...validation({ error, requiredText })}
      onChange={(value) => onChange?.(value as Id)}
      className={FIELD}
    >
      <FieldFrame label={label} hint={hint} error={error} requiredText={requiredText}>
        <div className="flex flex-col items-start">
          {options.map((option, index) => (
            <Radio
              key={option.id}
              value={option.id}
              isDisabled={option.isDisabled ?? false}
              {...(index === 0 && ref ? { inputRef: ref } : {})}
              className={`group flex min-h-target min-w-target cursor-pointer items-center gap-3 rounded-control data-disabled:cursor-default data-disabled:opacity-60 ${LABEL_FOCUS}`}
            >
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border-strong bg-surface-raised transition-colors group-data-invalid:border-danger group-data-selected:border-accent">
                <span className="size-3 rounded-full group-data-selected:bg-accent" />
              </span>
              <span className="min-w-0">{option.label}</span>
            </Radio>
          ))}
        </div>
      </FieldFrame>
    </AriaRadioGroup>
  );
}
