"use client";

import { cva } from "class-variance-authority";
import {
  Button as AriaButton,
  ProgressBar,
  composeRenderProps,
  type ButtonProps as AriaButtonProps,
} from "react-aria-components";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

/** No `className` or `style`: the look is chosen by `variant`, and utilities stay in this package. */
export interface ButtonProps extends Omit<AriaButtonProps, "className" | "style" | "render"> {
  variant?: ButtonVariant;
  /**
   * "In progress" in the page's language, read with the button when `isPending` starts. Without it
   * only the name of the button is repeated. Leave it out on a button that just waits for another
   * action, such as "Cancel".
   */
  pendingText?: string;
}

const button = cva(
  "inline-flex max-w-full wrap-break-word min-h-target min-w-target cursor-pointer items-center justify-center gap-2 rounded-control border px-4 py-2 font-semibold transition-colors data-disabled:cursor-default data-disabled:opacity-60 data-pending:cursor-default data-pending:opacity-60",
  {
    variants: {
      variant: {
        primary:
          "border-accent bg-accent text-on-accent data-hovered:border-accent-hover data-hovered:bg-accent-hover data-pressed:bg-accent-hover",
        secondary:
          "border-border-strong bg-surface-raised text-text data-hovered:border-text data-pressed:bg-highlight",
        danger:
          "border-danger bg-danger text-on-danger data-hovered:border-danger-hover data-hovered:bg-danger-hover data-pressed:bg-danger-hover",
        ghost:
          "border-transparent bg-transparent text-text data-hovered:bg-highlight data-pressed:bg-highlight",
      },
    },
  },
);

/**
 * Base button. While its action runs, use `isPending` instead of `isDisabled`: the button does
 * nothing but keeps the keyboard focus.
 */
export function Button({ variant = "primary", pendingText, children, ...props }: ButtonProps) {
  return (
    <>
      {/* React Aria turns a pending submit button into a plain one, and Enter submits a form that has
          one field and no submit button. A disabled submit button before it prevents that. */}
      {props.isPending && props.type === "submit" && <button type="submit" disabled hidden />}
      <AriaButton {...props} data-variant={variant} className={button({ variant })}>
        {composeRenderProps(children, (content, { isPending }) => (
          <>
            {content}
            {isPending && pendingText && (
              <ProgressBar isIndeterminate aria-label={pendingText} className="sr-only" />
            )}
          </>
        ))}
      </AriaButton>
    </>
  );
}
