import { Button } from "@knopagift/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { adminAuthSignIn, adminAuthSignInOptions } from "../api";
import { errorMessage } from "../auth/errors";
import { confirmWithPasskey, passkeysSupported } from "../auth/passkeys";
import { redirectSearch } from "../auth/redirect";
import { startSession } from "../auth/session";
import { Actions } from "../components/actions";
import { ErrorMessage, StatusMessage } from "../components/messages";
import { PageTitle } from "../components/page-title";
import { messages } from "../i18n/messages";

export const Route = createFileRoute("/sign-in")({
  validateSearch: redirectSearch,
  component: SignInPage,
});

function SignInPage() {
  const { redirect } = Route.useSearch();
  const queryClient = useQueryClient();
  const router = useRouter();

  const signIn = useMutation({
    mutationFn: async () =>
      adminAuthSignIn({ credential: await confirmWithPasskey(await adminAuthSignInOptions()) }),
    onSuccess: (me) => startSession({ queryClient, router }, me, redirect),
  });

  return (
    <>
      <PageTitle>{messages.signIn.title}</PageTitle>
      {passkeysSupported() ? (
        <>
          <p>{messages.signIn.intro}</p>
          {signIn.isError && <ErrorMessage>{errorMessage(signIn.error)}</ErrorMessage>}
          <StatusMessage>
            {signIn.isPending ? messages.passkeyPrompt.waiting : undefined}
          </StatusMessage>
          <Actions>
            <Button
              isPending={signIn.isPending}
              pendingText={messages.common.pending}
              onPress={() => signIn.mutate()}
            >
              {messages.signIn.submit}
            </Button>
            <Link to="/new-device" search={redirect ? { redirect } : {}}>
              {messages.signIn.newDevice}
            </Link>
          </Actions>
        </>
      ) : (
        <p role="alert">{messages.passkeyPrompt.unsupported}</p>
      )}
    </>
  );
}
