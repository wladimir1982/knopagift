import { zodResolver } from "@hookform/resolvers/zod";
import { RenameAdminPasskeyRequestSchema } from "@knopagift/contracts";
import type { ReactNode } from "react";
import { useForm } from "react-hook-form";
import { isAndroid, suggestPasskeyLabel } from "../auth/passkey-label";
import { messages } from "../i18n/messages";
import { StatusMessage } from "./messages";
import { PendingButton } from "./pending-button";
import { TextField } from "./text-field";

interface PasskeyFormProps {
  pending: boolean;
  onSubmit: (label: string) => void;
  /** The error of the last attempt. */
  error?: ReactNode;
  /** More buttons, after the submit button. */
  children?: ReactNode;
}

/** Names a new passkey and starts creating it: enrolment link, device code and settings. */
export function PasskeyForm({ pending, onSubmit, error, children }: PasskeyFormProps) {
  const form = useForm({
    resolver: zodResolver(RenameAdminPasskeyRequestSchema),
    defaultValues: { label: suggestPasskeyLabel(navigator.userAgent) },
  });
  return (
    <form noValidate onSubmit={(event) => void form.handleSubmit((v) => onSubmit(v.label))(event)}>
      <TextField
        {...form.register("label")}
        label={messages.passkeyForm.label}
        hint={messages.passkeyForm.labelHint}
        error={form.formState.errors.label && messages.passkeyForm.labelInvalid}
        autoComplete="off"
      />
      {isAndroid(navigator.userAgent) && <p className="hint">{messages.passkeyForm.androidHint}</p>}
      {error}
      <StatusMessage>{pending ? messages.passkeyPrompt.waiting : undefined}</StatusMessage>
      <div className="actions">
        <PendingButton type="submit" pending={pending}>
          {messages.passkeyForm.submit}
        </PendingButton>
        {children}
      </div>
    </form>
  );
}
