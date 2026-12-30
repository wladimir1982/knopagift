import { cva } from "class-variance-authority";

/** Shared with `Button`; only the states differ: it has them from React Aria, not from CSS. */
export const BUTTON_BASE =
  "inline-flex max-w-full wrap-break-word min-h-target min-w-target cursor-pointer items-center justify-center gap-2 rounded-control border px-4 py-2 font-semibold transition-colors";
export const BUTTON_PRIMARY = "border-accent bg-accent text-on-accent";
export const BUTTON_SECONDARY = "border-border-strong bg-surface-raised text-text";

/**
 * The look of `Button` for an element that is not one, as its `className`: a link that starts
 * something, or a native button on a page that must not wait for React Aria. Everything else uses
 * `Button`.
 */
export const buttonLook = cva(`${BUTTON_BASE} no-underline`, {
  variants: {
    variant: {
      primary: `${BUTTON_PRIMARY} hover:border-accent-hover hover:bg-accent-hover hover:text-on-accent active:bg-accent-hover`,
      secondary: `${BUTTON_SECONDARY} hover:border-text hover:text-text active:bg-highlight`,
    },
  },
  defaultVariants: { variant: "primary" },
});
