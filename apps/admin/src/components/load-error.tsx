import { Button } from "@knopagift/ui";
import { errorMessage } from "../auth/errors";
import { messages } from "../i18n/messages";

interface LoadErrorProps {
  error: unknown;
  isRetrying: boolean;
  onRetry: () => void;
}

/**
 * Part of a page did not load. Announced, but it does not take the focus as `ErrorMessage` does: a
 * person may be typing in a search field at that moment.
 */
export function LoadError({ error, isRetrying, onRetry }: LoadErrorProps) {
  return (
    <>
      <p role="alert" className="text-danger">
        {errorMessage(error)}
      </p>
      <Button isPending={isRetrying} pendingText={messages.common.loading} onPress={onRetry}>
        {messages.common.retry}
      </Button>
    </>
  );
}
