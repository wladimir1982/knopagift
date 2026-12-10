import { Button } from "@knopagift/ui";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { fetchHealth, healthQueryKey } from "../api/health";
import { messages } from "../i18n/messages";

export const Route = createFileRoute("/")({
  component: HomePage,
});

function HomePage() {
  const health = useQuery({ queryKey: healthQueryKey, queryFn: fetchHealth, retry: false });

  const status = health.isFetching
    ? messages.apiStatus.checking
    : health.isSuccess
      ? messages.apiStatus.online
      : messages.apiStatus.offline;

  return (
    <>
      <h1>{messages.home.title}</h1>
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
