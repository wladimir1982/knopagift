// What the router shows while a page loads, when it cannot load, and when it does not exist.
import { Link, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { Button } from "@knopagift/ui";
import { errorMessage } from "../auth/errors";
import { messages } from "../i18n/messages";
import { ErrorMessage } from "./messages";

export function Pending() {
  return <p role="status">{messages.common.loading}</p>;
}

export function LoadFailed({ error }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <>
      <h1>{messages.common.loadFailedTitle}</h1>
      <ErrorMessage>{errorMessage(error)}</ErrorMessage>
      <Button onClick={() => void router.invalidate()}>{messages.common.retry}</Button>
    </>
  );
}

export function NotFound() {
  return (
    <>
      <h1>{messages.common.notFoundTitle}</h1>
      <Link to="/">{messages.common.goHome}</Link>
    </>
  );
}
