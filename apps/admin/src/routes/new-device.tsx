import { Button } from "@knopagift/ui";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AdminDeviceCodeRequestSchema,
  AdminDeviceCodeVerifyRequestSchema,
} from "@knopagift/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import {
  adminAuthDeviceCodeOptions,
  adminAuthEnrolWithDeviceCode,
  adminAuthRequestDeviceCode,
  adminAuthVerifyDeviceCode,
  type DeviceCodeVerifyResponseDtoOutput,
} from "../api";
import { errorCode, errorMessage } from "../auth/errors";
import { createPasskey, passkeysSupported } from "../auth/passkeys";
import { redirectSearch } from "../auth/redirect";
import { startSession } from "../auth/session";
import { Actions } from "../components/actions";
import { FormTextField } from "../components/form-text-field";
import { ErrorMessage, StatusMessage } from "../components/messages";
import { PageTitle } from "../components/page-title";
import { PasskeyForm } from "../components/passkey-form";
import { format } from "../i18n/format";
import { messages } from "../i18n/messages";

export const Route = createFileRoute("/new-device")({
  validateSearch: redirectSearch,
  component: NewDevicePage,
});

type Step =
  | { name: "email" }
  | { name: "code"; email: string }
  | { name: "passkey"; verified: DeviceCodeVerifyResponseDtoOutput; receivedAt: number };

/**
 * A challenge is valid 5 minutes, the ticket 10 (ADR-0006). Older options are replaced before the
 * prompt: otherwise the device would save a passkey that the API then refuses.
 */
const OPTIONS_FRESH_MS = 4 * 60_000;

/** A passkey for a device without one: e-mail → 6-digit code → create the passkey (ADR-0006). */
function NewDevicePage() {
  const { redirect } = Route.useSearch();
  const [step, setStep] = useState<Step>({ name: "email" });

  if (!passkeysSupported()) {
    return (
      <>
        <PageTitle>{messages.newDevice.emailTitle}</PageTitle>
        <p role="alert">{messages.passkeyPrompt.unsupported}</p>
      </>
    );
  }
  switch (step.name) {
    case "email":
      return <EmailStep redirect={redirect} onSent={(email) => setStep({ name: "code", email })} />;
    case "code":
      return (
        <CodeStep
          email={step.email}
          onVerified={(verified) => setStep({ name: "passkey", verified, receivedAt: Date.now() })}
          onOtherEmail={() => setStep({ name: "email" })}
        />
      );
    case "passkey":
      return (
        <PasskeyStep
          verified={step.verified}
          receivedAt={step.receivedAt}
          redirect={redirect}
          onRestart={() => setStep({ name: "email" })}
        />
      );
  }
}

function EmailStep({
  redirect,
  onSent,
}: {
  redirect: string | undefined;
  onSent: (email: string) => void;
}) {
  const form = useForm({
    resolver: zodResolver(AdminDeviceCodeRequestSchema),
    defaultValues: { email: "" },
  });
  const request = useMutation({
    mutationFn: (email: string) => adminAuthRequestDeviceCode({ email }),
    onSuccess: (_, email) => onSent(email),
  });

  return (
    <>
      <PageTitle>{messages.newDevice.emailTitle}</PageTitle>
      <p>{messages.newDevice.emailIntro}</p>
      <form
        noValidate
        onSubmit={(event) => void form.handleSubmit((v) => request.mutate(v.email))(event)}
      >
        <FormTextField
          control={form.control}
          name="email"
          type="email"
          label={messages.newDevice.email}
          error={form.formState.errors.email && messages.newDevice.emailInvalid}
          autoComplete="email"
          autoCapitalize="none"
        />
        {request.isError && <ErrorMessage>{errorMessage(request.error)}</ErrorMessage>}
        <Actions>
          <Button type="submit" isPending={request.isPending} pendingText={messages.common.pending}>
            {messages.newDevice.sendCode}
          </Button>
          <Link to="/sign-in" search={redirect ? { redirect } : {}}>
            {messages.newDevice.backToSignIn}
          </Link>
        </Actions>
      </form>
    </>
  );
}

const CodeFormSchema = AdminDeviceCodeVerifyRequestSchema.pick({ code: true });

function CodeStep({
  email,
  onVerified,
  onOtherEmail,
}: {
  email: string;
  onVerified: (verified: DeviceCodeVerifyResponseDtoOutput) => void;
  onOtherEmail: () => void;
}) {
  const form = useForm({ resolver: zodResolver(CodeFormSchema), defaultValues: { code: "" } });
  const verify = useMutation({
    mutationFn: (code: string) => adminAuthVerifyDeviceCode({ email, code }),
    onSuccess: onVerified,
    onError: (error) => {
      if (errorCode(error) === "device_code_failed") {
        form.setError("code", { type: "server" }, { shouldFocus: true });
      }
    },
  });
  const resend = useMutation({ mutationFn: () => adminAuthRequestDeviceCode({ email }) });

  // One at a time: a new code makes the API drop the previous one, even if it was just accepted.
  const pending = verify.isPending || resend.isPending;
  const codeError = form.formState.errors.code;
  // A refused code is shown at the field; anything else (no connection, too many attempts) below.
  const failure = [verify.error, resend.error].find(
    (error) => error && errorCode(error) !== "device_code_failed",
  );

  return (
    <>
      <PageTitle>{messages.newDevice.codeTitle}</PageTitle>
      <p>{format(messages.newDevice.codeIntro, { email })}</p>
      <form
        noValidate
        onSubmit={(event) =>
          void form.handleSubmit((v) => {
            resend.reset();
            verify.mutate(v.code);
          })(event)
        }
      >
        <FormTextField
          // Codes are often copied with spaces: "123 456".
          control={form.control}
          name="code"
          parse={(value) => value.replace(/\s/g, "")}
          label={messages.newDevice.code}
          error={
            codeError &&
            (codeError.type === "server"
              ? messages.newDevice.codeFailed
              : messages.newDevice.codeInvalid)
          }
          inputMode="numeric"
          autoComplete="one-time-code"
        />
        {failure && <ErrorMessage>{errorMessage(failure)}</ErrorMessage>}
        <StatusMessage>{resend.isSuccess ? messages.newDevice.resent : undefined}</StatusMessage>
        <Actions>
          <Button type="submit" isPending={pending} pendingText={messages.common.pending}>
            {messages.newDevice.submitCode}
          </Button>
          <Button
            variant="secondary"
            isPending={pending}
            pendingText={messages.common.pending}
            onPress={() => {
              verify.reset();
              form.reset();
              resend.mutate();
            }}
          >
            {messages.newDevice.resend}
          </Button>
          <Button variant="secondary" isPending={pending} onPress={onOtherEmail}>
            {messages.newDevice.otherEmail}
          </Button>
        </Actions>
      </form>
      <p className="my-2 text-text-muted">{messages.newDevice.noMail}</p>
    </>
  );
}

function PasskeyStep({
  verified,
  receivedAt,
  redirect,
  onRestart,
}: {
  verified: DeviceCodeVerifyResponseDtoOutput;
  receivedAt: number;
  redirect: string | undefined;
  onRestart: () => void;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { ticket } = verified;
  // The options that came with the ticket serve the first attempt; a challenge is single-use, so
  // every later one asks for new options instead of a new code.
  const firstOptions = useRef<DeviceCodeVerifyResponseDtoOutput["options"] | null>(
    verified.options,
  );

  const enrol = useMutation({
    mutationFn: async (label: string) => {
      const fresh = Date.now() - receivedAt < OPTIONS_FRESH_MS ? firstOptions.current : null;
      firstOptions.current = null;
      const options = fresh ?? (await adminAuthDeviceCodeOptions({ ticket }));
      const credential = await createPasskey(options);
      return adminAuthEnrolWithDeviceCode({ ticket, credential, label });
    },
    onSuccess: (me) => startSession({ queryClient, router }, me, redirect),
  });

  return (
    <>
      <PageTitle>{messages.newDevice.passkeyTitle}</PageTitle>
      <p>{messages.newDevice.passkeyIntro}</p>
      <PasskeyForm
        pending={enrol.isPending}
        onSubmit={(label) => enrol.mutate(label)}
        error={
          enrol.isError && (
            <ErrorMessage>
              {errorCode(enrol.error) === "enrolment_failed"
                ? messages.newDevice.passkeyFailed
                : errorMessage(enrol.error)}
            </ErrorMessage>
          )
        }
      >
        {enrol.isError && (
          <Button variant="secondary" onPress={onRestart}>
            {messages.newDevice.restart}
          </Button>
        )}
      </PasskeyForm>
    </>
  );
}
