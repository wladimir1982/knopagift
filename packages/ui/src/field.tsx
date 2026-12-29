"use client";

// The parts every form field shares. Not exported from the package.
import type { ReactNode } from "react";
import { FieldError, Label, Text } from "react-aria-components";

export interface FieldTexts {
  label: string;
  hint?: string | undefined;
  /**
   * Makes the field required: "required" in the page's language. People see an asterisk after the
   * label, screen readers read this text instead of it.
   */
  requiredText?: string | undefined;
  /** The message of a wrong value. It also marks the field as invalid. */
  error?: string | undefined;
}

/** The box of an input or of the button that opens a list. */
export const CONTROL =
  "min-h-target w-full min-w-0 rounded-control border border-border-strong bg-surface-raised px-4 py-2 text-text placeholder:text-text-muted data-disabled:opacity-60 data-invalid:border-danger";

/** A square button inside a field: its label comes from React Aria, in the language of the page. */
export const ICON_BUTTON =
  "flex size-target shrink-0 cursor-pointer items-center justify-center rounded-control border border-border-strong bg-surface-raised text-text transition-colors data-disabled:cursor-default data-disabled:opacity-60 data-hovered:bg-highlight data-pressed:bg-highlight";

/** For a label whose input is hidden: the label shows the focus of the input. */
export const LABEL_FOCUS =
  "data-focus-visible:outline-2 data-focus-visible:outline-offset-2 data-focus-visible:outline-focus";

/** Every field is a column of its parts. Long words break: fonts and text sizes vary by device. */
export const FIELD = "flex min-w-0 flex-col gap-1 wrap-anywhere";

/**
 * Validation messages come from the form (React Hook Form with the schemas of `packages/contracts`),
 * not from the browser.
 */
export const validation = ({ error, requiredText }: Pick<FieldTexts, "error" | "requiredText">) =>
  ({
    isInvalid: Boolean(error),
    isRequired: Boolean(requiredText),
    validationBehavior: "aria",
  }) as const;

/** The text of a label, with the mark of a required field. */
export function LabelText({ label, requiredText }: Pick<FieldTexts, "label" | "requiredText">) {
  return (
    <>
      {label}
      {requiredText && (
        <>
          {" "}
          <span aria-hidden="true" className="text-danger">
            *
          </span>{" "}
          <span className="sr-only">{requiredText}</span>
        </>
      )}
    </>
  );
}

/** Hint and error. Both are read with the field; the error is also announced when it appears. */
export function FieldMessages({ hint, error }: Pick<FieldTexts, "hint" | "error">) {
  return (
    <>
      {hint && (
        <Text slot="description" className="text-sm text-text-muted">
          {hint}
        </Text>
      )}
      {error && (
        <FieldError className="text-sm text-danger">
          {/* After Enter the focus is already in the field, so moving it there announces nothing. */}
          <span role="alert">{error}</span>
        </FieldError>
      )}
    </>
  );
}

export function FieldFrame({
  label,
  hint,
  error,
  requiredText,
  children,
}: FieldTexts & { children: ReactNode }) {
  return (
    <>
      <Label className="font-semibold">
        <LabelText label={label} requiredText={requiredText} />
      </Label>
      {children}
      <FieldMessages hint={hint} error={error} />
    </>
  );
}
