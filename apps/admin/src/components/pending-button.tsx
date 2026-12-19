import { Button, type ButtonProps } from "@knopagift/ui";

export interface PendingButtonProps extends ButtonProps {
  pending: boolean;
}

/**
 * A button that does nothing while its action runs. `aria-disabled` instead of `disabled` keeps the
 * keyboard focus on it; cancelling the click also stops a form from being submitted twice.
 */
export function PendingButton({ pending, onClick, ...props }: PendingButtonProps) {
  return (
    <Button
      {...props}
      aria-disabled={pending}
      onClick={(event) => {
        if (pending) event.preventDefault();
        else onClick?.(event);
      }}
    />
  );
}
