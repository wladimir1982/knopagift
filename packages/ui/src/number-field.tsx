"use client";

import type { Ref } from "react";
import {
  Button,
  Group,
  Input,
  NumberField as AriaNumberField,
  type NumberFieldProps as AriaNumberFieldProps,
} from "react-aria-components";
import { CONTROL, FIELD, FieldFrame, ICON_BUTTON, validation, type FieldTexts } from "./field.js";
import { DashIcon, PlusIcon } from "./icons.js";

export interface NumberFieldProps
  extends
    FieldTexts,
    Omit<
      AriaNumberFieldProps,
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
  /** `null` is an empty field, never `NaN`. */
  value?: number | null;
  defaultValue?: number;
  /** Called when the person leaves the field or uses a step button, not on every key. */
  onChange?: (value: number | null) => void;
  ref?: Ref<HTMLInputElement>;
}

/** A number in the format of the page's language, with step buttons. */
export function NumberField({
  label,
  hint,
  error,
  requiredText,
  value,
  onChange,
  ref,
  ...props
}: NumberFieldProps) {
  return (
    <AriaNumberField
      // Scrolling the page over a focused field must not change a price or a stock.
      isWheelDisabled
      {...props}
      {...validation({ error, requiredText })}
      // React Aria's empty value is NaN; `undefined` leaves the field uncontrolled.
      value={value === null ? NaN : value}
      onChange={(next) => onChange?.(Number.isNaN(next) ? null : next)}
      className={FIELD}
    >
      <FieldFrame label={label} hint={hint} error={error} requiredText={requiredText}>
        <Group className="flex gap-2">
          <Button slot="decrement" className={ICON_BUTTON}>
            <DashIcon />
          </Button>
          <Input ref={ref} className={`${CONTROL} text-center`} />
          <Button slot="increment" className={ICON_BUTTON}>
            <PlusIcon />
          </Button>
        </Group>
      </FieldFrame>
    </AriaNumberField>
  );
}
