import { cva } from "class-variance-authority";

/**
 * The look of `Button` for an element that is not one, as its `className`: a link that starts
 * something, or a native button on a page that must not wait for React Aria. Everything else uses
 * `Button`.
 */
export const buttonLook = cva(
  "inline-flex max-w-full min-h-target min-w-target cursor-pointer items-center justify-center gap-2 rounded-control border px-4 py-2 font-semibold wrap-break-word no-underline transition-colors",
  {
    variants: {
      variant: {
        primary:
          "border-accent bg-accent text-on-accent hover:border-accent-hover hover:bg-accent-hover hover:text-on-accent active:bg-accent-hover",
        secondary:
          "border-border-strong bg-surface-raised text-text hover:border-text hover:text-text active:bg-highlight",
      },
    },
    defaultVariants: { variant: "primary" },
  },
);
