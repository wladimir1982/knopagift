"use client";

import type { ReactNode } from "react";
import {
  Dialog as AriaDialog,
  Heading,
  Modal,
  ModalOverlay,
  type ModalOverlayProps,
} from "react-aria-components";

/** Holds a `Button` and the `Dialog` it opens. */
export { DialogTrigger, type DialogTriggerProps } from "react-aria-components";

export interface DialogProps extends Pick<ModalOverlayProps, "isOpen" | "onOpenChange"> {
  title: string;
  /** `alertdialog` for a question that must be answered, such as deleting something. */
  role?: "dialog" | "alertdialog";
  /** A press outside closes the dialog. Off by default: on a phone it is easily done by mistake. */
  isDismissable?: boolean;
  children: ReactNode | ((close: () => void) => ReactNode);
  /** The buttons at the bottom. */
  actions: ReactNode | ((close: () => void) => ReactNode);
}

/**
 * A window over the page; higher than the screen, it scrolls as a whole. It holds the focus and gives it back to the button that opened it. Escape
 * closes it; always give people a button for that too, in `actions`. Open it with `DialogTrigger`,
 * or with `isOpen` and `onOpenChange`.
 */
export function Dialog({
  title,
  role = "dialog",
  isDismissable = false,
  children,
  actions,
  ...props
}: DialogProps) {
  return (
    <ModalOverlay
      {...props}
      isDismissable={isDismissable}
      className="fixed inset-0 z-overlay flex h-(--visual-viewport-height) items-center justify-center bg-backdrop p-4 transition-opacity duration-normal data-entering:opacity-0 data-exiting:opacity-0"
    >
      <Modal className="flex max-h-full w-full max-w-dialog">
        <AriaDialog
          role={role}
          className="max-h-full min-w-0 grow overflow-auto rounded-card bg-surface-raised p-6 wrap-anywhere text-text shadow-overlay outline-none"
        >
          {({ close }) => (
            <>
              <Heading slot="title" className="mt-0 mb-4">
                {title}
              </Heading>
              {typeof children === "function" ? children(close) : children}
              <div className="mt-6 flex flex-wrap justify-end gap-3">
                {typeof actions === "function" ? actions(close) : actions}
              </div>
            </>
          )}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
