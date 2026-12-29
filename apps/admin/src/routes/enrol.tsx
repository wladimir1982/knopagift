import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useLocation, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { adminAuthEnrol, adminAuthEnrolmentOptions } from "../api";
import { errorCode, errorMessage } from "../auth/errors";
import { createPasskey, passkeysSupported } from "../auth/passkeys";
import { startSession } from "../auth/session";
import { Actions } from "../components/actions";
import { ErrorMessage } from "../components/messages";
import { PageTitle } from "../components/page-title";
import { PasskeyForm } from "../components/passkey-form";
import { messages } from "../i18n/messages";

export const Route = createFileRoute("/enrol")({
  component: EnrolPage,
});

function tokenFrom(hash: string): string | undefined {
  return new URLSearchParams(hash).get("token") || undefined;
}

/**
 * Opens from the one-time link the CLI prints, `/enrol#token=…`. The token is in the fragment, which
 * browsers never send to a server (ADR-0006).
 */
function EnrolPage() {
  const router = useRouter();
  const tokenInUrl = useLocation({ select: (location) => tokenFrom(location.hash) });
  const [token, setToken] = useState(tokenInUrl);
  // Another link opened in the same tab changes only the fragment, so the page stays mounted.
  if (tokenInUrl && tokenInUrl !== token) setToken(tokenInUrl);

  // The token is a credential: once read, it leaves the address bar and the tab's history.
  useEffect(() => {
    if (tokenInUrl) router.history.replace("/enrol");
  }, [tokenInUrl, router]);

  return (
    <>
      <PageTitle>{messages.enrol.title}</PageTitle>
      <EnrolContent token={token} />
    </>
  );
}

function EnrolContent({ token }: { token: string | undefined }) {
  if (!passkeysSupported()) return <p role="alert">{messages.passkeyPrompt.unsupported}</p>;
  if (!token) {
    return (
      <>
        <p role="alert">{messages.enrol.missingToken}</p>
        <Actions>
          <Link to="/sign-in">{messages.enrol.goToSignIn}</Link>
        </Actions>
      </>
    );
  }
  return <EnrolForm key={token} token={token} />;
}

function EnrolForm({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const router = useRouter();

  const enrol = useMutation({
    mutationFn: async (label: string) => {
      const credential = await createPasskey(await adminAuthEnrolmentOptions({ token }));
      return adminAuthEnrol({ token, credential, label });
    },
    onSuccess: (me) => startSession({ queryClient, router }, me, undefined),
  });

  return (
    <>
      <p>{messages.enrol.intro}</p>
      <PasskeyForm
        pending={enrol.isPending}
        onSubmit={(label) => enrol.mutate(label)}
        error={
          enrol.isError && (
            <ErrorMessage>
              {errorCode(enrol.error) === "enrolment_failed"
                ? messages.enrol.failed
                : errorMessage(enrol.error)}
            </ErrorMessage>
          )
        }
      >
        <Link to="/sign-in">{messages.enrol.goToSignIn}</Link>
      </PasskeyForm>
    </>
  );
}
