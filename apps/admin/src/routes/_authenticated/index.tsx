import { Button } from "@knopagift/ui";
import { createFileRoute } from "@tanstack/react-router";
import { useHealthCheck } from "../../api";
import { PageTitle } from "../../components/page-title";
import { messages } from "../../i18n/messages";

export const Route = createFileRoute("/_authenticated/")({
  component: HomePage,
});

function HomePage() {
  const health = useHealthCheck({ query: { retry: false } });

  const status = health.isFetching
    ? messages.apiStatus.checking
    : health.isSuccess
      ? messages.apiStatus.online
      : messages.apiStatus.offline;

  return (
    <>
      <PageTitle>{messages.home.title}</PageTitle>
      <p>{messages.home.intro}</p>
      <p role="status">{status}</p>
      {/* aria-disabled instead of disabled keeps keyboard focus on the button while checking. */}
      <Button
        aria-disabled={health.isFetching}
        onClick={() => {
          if (!health.isFetching) void health.refetch();
        }}
      >
        {messages.apiStatus.retry}
      </Button>
    </>
  );
}
