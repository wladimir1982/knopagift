import { cva } from "class-variance-authority";
import { SparkIcon } from "./icons.js";

export type BadgeTone = "neutral" | "accent" | "success" | "danger";

const badge = cva(
  "inline-flex max-w-full items-center gap-1 rounded-control border bg-surface-raised px-2 py-1 text-sm font-semibold wrap-anywhere",
  {
    variants: {
      tone: {
        neutral: "border-border-strong text-text",
        accent: "border-accent text-accent",
        success: "border-success text-success",
        danger: "border-danger text-danger",
      },
    },
  },
);

export interface BadgeProps {
  /** Says everything by itself: the colour of `tone` only helps to find it. */
  children: string;
  tone?: BadgeTone;
}

/** A short state of something, for example of a product in a list. */
export function Badge({ children, tone = "neutral" }: BadgeProps) {
  return <span className={badge({ tone })}>{children}</span>;
}

export interface AiLabelProps {
  /** "AI visualisation" in the page's language, from the app's translation files. */
  children: string;
}

/**
 * Marks AI-generated media (ADR-0011): required next to every such image or video, in galleries and
 * the 360° viewer too. Its own background keeps it readable on top of any picture.
 */
export function AiLabel({ children }: AiLabelProps) {
  return (
    <span className={badge({ tone: "neutral" })}>
      <SparkIcon />
      {children}
    </span>
  );
}
