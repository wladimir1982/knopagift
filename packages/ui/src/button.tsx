import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary";

/** No `className`: the look is chosen by `variant`, and utilities stay inside this package. */
export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  variant?: ButtonVariant;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "border-accent bg-accent text-on-accent not-aria-disabled:enabled:hover:border-accent-hover not-aria-disabled:enabled:hover:bg-accent-hover",
  secondary:
    "border-border-strong bg-surface-raised text-text not-aria-disabled:enabled:hover:border-text",
};

/** Base button. Use `aria-disabled` to keep the keyboard focus on a button that does nothing now. */
export function Button({ variant = "primary", type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      data-variant={variant}
      className={`min-h-target min-w-target cursor-pointer rounded-control border px-4 py-2 font-semibold transition-colors disabled:cursor-default disabled:opacity-60 aria-disabled:cursor-default aria-disabled:opacity-60 ${VARIANTS[variant]}`}
      {...props}
    />
  );
}
