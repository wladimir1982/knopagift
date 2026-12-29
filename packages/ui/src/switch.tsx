"use client";

import type { Ref } from "react";
import { SwitchButton, SwitchField, type SwitchFieldProps } from "react-aria-components";
import { FIELD, FieldMessages, LABEL_FOCUS, type FieldTexts } from "./field.js";

export interface SwitchProps
  extends
    Pick<FieldTexts, "label" | "hint">,
    Omit<
      SwitchFieldProps,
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

/** Turns something on or off at once. For a choice saved with a form use `Checkbox`. */
export function Switch({ label, hint, ref, ...props }: SwitchProps) {
  return (
    <SwitchField {...props} inputRef={ref} className={FIELD}>
      <SwitchButton
        className={`group flex min-h-target min-w-target cursor-pointer items-center gap-3 rounded-control data-disabled:cursor-default data-disabled:opacity-60 ${LABEL_FOCUS}`}
      >
        <span className="flex w-12 shrink-0 rounded-full border border-border-strong bg-surface-raised p-1 transition-colors group-data-selected:border-accent group-data-selected:bg-accent">
          <span className="size-4 rounded-full bg-border-strong transition-transform group-data-selected:translate-x-6 group-data-selected:bg-on-accent" />
        </span>
        <span className="min-w-0">{label}</span>
      </SwitchButton>
      <FieldMessages hint={hint} />
    </SwitchField>
  );
}
