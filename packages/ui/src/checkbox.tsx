"use client";

import type { Ref } from "react";
import { CheckboxButton, CheckboxField, type CheckboxFieldProps } from "react-aria-components";
import {
  FIELD,
  FieldMessages,
  LABEL_FOCUS,
  LabelText,
  validation,
  type FieldTexts,
} from "./field.js";
import { CheckIcon, DashIcon } from "./icons.js";

export interface CheckboxProps
  extends
    FieldTexts,
    Omit<
      CheckboxFieldProps,
      | "children"
      | "className"
      | "style"
      | "render"
      | "isInvalid"
      | "isRequired"
      | "validate"
      | "validationBehavior"
      | "inputRef"
      | "ref"
    > {
  ref?: Ref<HTMLInputElement>;
}

/** One yes-or-no choice of a form. With React Hook Form pass `isSelected={field.value}`. */
export function Checkbox({ label, hint, error, requiredText, ref, ...props }: CheckboxProps) {
  return (
    <CheckboxField
      {...props}
      {...validation({ error, requiredText })}
      inputRef={ref}
      className={FIELD}
    >
      <CheckboxButton
        className={`group flex min-h-target min-w-target cursor-pointer items-center gap-3 rounded-control data-disabled:cursor-default data-disabled:opacity-60 ${LABEL_FOCUS}`}
      >
        {({ isSelected, isIndeterminate }) => (
          <>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-control border border-border-strong bg-surface-raised text-on-accent transition-colors group-data-indeterminate:border-accent group-data-indeterminate:bg-accent group-data-invalid:border-danger group-data-selected:border-accent group-data-selected:bg-accent">
              {isIndeterminate ? <DashIcon /> : isSelected && <CheckIcon />}
            </span>
            <span className="min-w-0">
              <LabelText label={label} requiredText={requiredText} />
            </span>
          </>
        )}
      </CheckboxButton>
      <FieldMessages hint={hint} error={error} />
    </CheckboxField>
  );
}
