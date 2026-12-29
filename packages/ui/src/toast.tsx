"use client";

// React Aria exports its toast only as UNSTABLE_*, so its API may change in any release. This file is
// the only one that uses it: the apps know `showToast` and `Toasts`.
import { cva } from "class-variance-authority";
import {
  Button as AriaButton,
  Text,
  UNSTABLE_Toast as AriaToast,
  UNSTABLE_ToastContent as AriaToastContent,
  UNSTABLE_ToastList as AriaToastList,
  UNSTABLE_ToastQueue as AriaToastQueue,
  UNSTABLE_ToastRegion as AriaToastRegion,
} from "react-aria-components";
import { Button } from "./button.js";
import { CloseIcon } from "./icons.js";

export type ToastTone = "neutral" | "success" | "danger";

export interface ToastMessage {
  text: string;
  tone?: ToastTone;
  /** One thing to do about the message, such as undoing. It also closes the toast. */
  action?: { label: string; onPress: () => void };
  /** Called however the toast closes: by a person, by the action or by the timer. */
  onClose?: () => void;
}

/** Long enough to read a sentence or two; hovering or focusing the toasts stops the clock. */
const TIMEOUT_MS = 8_000;

const queue = new AriaToastQueue<ToastMessage>({ maxVisibleToasts: 3 });

/**
 * Shows a short message over the page and returns a function that closes it. A message with an action
 * and an error stay until a person closes them; the others go away by themselves. Errors of a form
 * belong to its fields, not here.
 */
export function showToast(message: ToastMessage): () => void {
  const stays = message.action !== undefined || message.tone === "danger";
  const key = queue.add(message, {
    ...(stays ? {} : { timeout: TIMEOUT_MS }),
    ...(message.onClose ? { onClose: message.onClose } : {}),
  });
  return () => queue.close(key);
}

const toast = cva(
  "flex items-start gap-2 rounded-card border bg-surface-raised p-2 text-text shadow-overlay",
  {
    variants: {
      tone: {
        neutral: "border-border-strong",
        success: "border-success",
        danger: "border-danger",
      },
    },
  },
);

/** The place where toasts appear. An app renders it once. */
export function Toasts() {
  return (
    <AriaToastRegion
      queue={queue}
      className="fixed inset-x-4 bottom-4 z-toast mx-auto max-w-dialog rounded-card data-focus-visible:outline-2 data-focus-visible:outline-offset-2 data-focus-visible:outline-focus"
    >
      <AriaToastList<ToastMessage> className="flex flex-col gap-2">
        {({ toast: item }) => {
          const { text, tone = "neutral", action } = item.content;
          return (
            <AriaToast toast={item} data-tone={tone} className={toast({ tone })}>
              <div className="flex min-h-target min-w-0 grow flex-wrap items-center gap-2 ps-2">
                <AriaToastContent className="min-w-0 grow wrap-anywhere">
                  <Text slot="title">{text}</Text>
                </AriaToastContent>
                {action && (
                  <Button
                    variant="secondary"
                    onPress={() => {
                      action.onPress();
                      queue.close(item.key);
                    }}
                  >
                    {action.label}
                  </Button>
                )}
              </div>
              <AriaButton
                slot="close"
                className="flex size-target shrink-0 cursor-pointer items-center justify-center rounded-control transition-colors data-hovered:bg-highlight data-pressed:bg-highlight"
              >
                <CloseIcon />
              </AriaButton>
            </AriaToast>
          );
        }}
      </AriaToastList>
    </AriaToastRegion>
  );
}
