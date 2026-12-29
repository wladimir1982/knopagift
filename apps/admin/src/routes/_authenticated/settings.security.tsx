import { Button } from "@knopagift/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { adminAuthSignOut, adminAuthSignOutEverywhere } from "../../api";
import { errorMessage } from "../../auth/errors";
import { endSession } from "../../auth/session";
import { Actions } from "../../components/actions";
import { ErrorMessage } from "../../components/messages";
import { PageTitle } from "../../components/page-title";
import { PasskeySettings } from "../../components/passkey-settings";
import { format } from "../../i18n/format";
import { messages } from "../../i18n/messages";

export const Route = createFileRoute("/_authenticated/settings/security")({
  component: SecurityPage,
});

function SecurityPage() {
  const { admin } = Route.useRouteContext({ select: (context) => context.me });
  const queryClient = useQueryClient();
  const router = useRouter();

  const onSuccess = () => endSession({ queryClient, router });
  const signOut = useMutation({ mutationFn: () => adminAuthSignOut(), onSuccess });
  const signOutEverywhere = useMutation({
    mutationFn: () => adminAuthSignOutEverywhere(),
    onSuccess,
  });
  // Only the latest attempt's error is shown.
  const startSignOut = () => {
    signOutEverywhere.reset();
    signOut.mutate();
  };
  const startSignOutEverywhere = () => {
    signOut.reset();
    signOutEverywhere.mutate();
  };
  const pending = signOut.isPending || signOutEverywhere.isPending;
  const error = signOut.error ?? signOutEverywhere.error;

  return (
    <>
      <PageTitle>{messages.security.title}</PageTitle>
      <p>{format(messages.security.account, { name: admin.displayName, email: admin.email })}</p>

      <PasskeySettings signingOut={pending} onSignOutEverywhere={startSignOutEverywhere} />

      <section aria-labelledby="sessions-title">
        <h2 id="sessions-title">{messages.security.sessionsTitle}</h2>
        {error && (
          <ErrorMessage key={signOut.isError ? "here" : "everywhere"}>
            {errorMessage(error)}
          </ErrorMessage>
        )}
        <Actions>
          <Button isPending={pending} pendingText={messages.common.pending} onPress={startSignOut}>
            {messages.security.signOut}
          </Button>
          <Button
            variant="secondary"
            isPending={pending}
            pendingText={messages.common.pending}
            aria-describedby="sign-out-everywhere-hint"
            onPress={startSignOutEverywhere}
          >
            {messages.security.signOutEverywhere}
          </Button>
        </Actions>
        <p id="sign-out-everywhere-hint" className="my-2 text-text-muted">
          {messages.security.signOutEverywhereHint}
        </p>
      </section>
    </>
  );
}
