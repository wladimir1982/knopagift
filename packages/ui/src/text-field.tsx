"use client";

import type { Ref } from "react";
import {
  Input,
  TextArea as AriaTextArea,
  TextField as AriaTextField,
  type TextFieldProps as AriaTextFieldProps,
} from "react-aria-components";
import { CONTROL, FIELD, FieldFrame, validation, type FieldTexts } from "./field.js";

type Shared = FieldTexts &
  Omit<
    AriaTextFieldProps,
    | "children"
    | "className"
    | "style"
    | "render"
    | "isInvalid"
    | "isRequired"
    | "validate"
    | "validationBehavior"
    | "ref"
  >;

/**
 * `value` and `onChange(value)` as in every field here, so `{...field}` of React Hook Form's
 * `useController` fits; a disabled form also needs `isDisabled={field.disabled}` (`register` does not: it needs an uncontrolled input).
 */
export interface TextFieldProps extends Shared {
  placeholder?: string;
  /** What a phone's keyboard capitalises: `none` for addresses and codes. */
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  ref?: Ref<HTMLInputElement>;
}

export function TextField({
  label,
  hint,
  error,
  requiredText,
  placeholder,
  autoCapitalize,
  ref,
  ...props
}: TextFieldProps) {
  return (
    <AriaTextField {...props} {...validation({ error, requiredText })} className={FIELD}>
      <FieldFrame label={label} hint={hint} error={error} requiredText={requiredText}>
        <Input
          ref={ref}
          placeholder={placeholder}
          autoCapitalize={autoCapitalize}
          className={CONTROL}
        />
      </FieldFrame>
    </AriaTextField>
  );
}

export interface TextAreaProps extends Omit<Shared, "type" | "pattern"> {
  placeholder?: string;
  /** The height in lines before a person changes it. */
  rows?: number;
  ref?: Ref<HTMLTextAreaElement>;
}

export function TextArea({
  label,
  hint,
  error,
  requiredText,
  placeholder,
  rows = 4,
  ref,
  ...props
}: TextAreaProps) {
  return (
    <AriaTextField {...props} {...validation({ error, requiredText })} className={FIELD}>
      <FieldFrame label={label} hint={hint} error={error} requiredText={requiredText}>
        <AriaTextArea
          ref={ref}
          rows={rows}
          placeholder={placeholder}
          className={`${CONTROL} resize-y`}
        />
      </FieldFrame>
    </AriaTextField>
  );
}
