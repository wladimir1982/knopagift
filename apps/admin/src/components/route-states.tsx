// What the router shows while a page loads, when it cannot load, and when it does not exist.
import { Button } from "@knopagift/ui";
import { Link, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { errorMessage } from "../auth/errors";
import { messages } from "../i18n/messages";
import { Actions } from "./actions";
import { ErrorMessage } from "./messages";
import { PageTitle } from "./page-title";

export function Pending() {
  return <p role="status">{messages.common.loading}</p>;
}

export function LoadFailed({ error }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <>
      <PageTitle>{messages.common.loadFailedTitle}</PageTitle>
      <ErrorMessage>{errorMessage(error)}</ErrorMessage>
      <Button onPress={() => void router.invalidate()}>{messages.common.retry}</Button>
    </>
  );
}

export function NotFound() {
  return (
    <>
      <PageTitle>{messages.common.notFoundTitle}</PageTitle>
      <Actions>
        <Link to="/">{messages.common.goHome}</Link>
      </Actions>
    </>
  );
}
