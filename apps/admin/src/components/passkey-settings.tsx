import { Button } from "@knopagift/ui";
import { zodResolver } from "@hookform/resolvers/zod";
import { RenameAdminPasskeyRequestSchema } from "@knopagift/contracts";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import {
  adminPasskeysRegister,
  adminPasskeysRegistrationOptions,
  adminPasskeysRemove,
  adminPasskeysRename,
  getAdminPasskeysListQueryKey,
  useAdminPasskeysList,
  type PasskeyDtoOutput,
  type PasskeyListResponseDtoOutput,
} from "../api";
import { errorMessage } from "../auth/errors";
import { PasskeyError, createPasskey } from "../auth/passkeys";
import { withStepUp } from "../auth/step-up";
import { format, formatDateTime } from "../i18n/format";
import { messages } from "../i18n/messages";
import { Actions } from "./actions";
import { FormTextField } from "./form-text-field";
import { ErrorMessage, StatusMessage } from "./messages";
import { PasskeyForm } from "./passkey-form";

interface SignOutEverywhereProps {
  signingOut: boolean;
  onSignOutEverywhere: () => void;
}

/** What is open in the passkey section: at most one thing, so a phone screen stays short. */
type Open = { name: "add" } | { name: "rename" | "remove"; id: string } | null;

const CARD = "my-4 rounded-card border border-border bg-surface-raised p-4";

/** Shared by rename, remove and add, so the whole section knows that one of them is running. */
const CHANGE_KEY = ["passkey-change"];

/**
 * The admin's passkeys: list, rename, remove and add (ADR-0006). A form cannot be closed, nor
 * another one opened, while its request runs: that would look cancelled although the API still
 * carries it out.
 */
export function PasskeySettings({ signingOut, onSignOutEverywhere }: SignOutEverywhereProps) {
  const queryClient = useQueryClient();
  const passkeys = useAdminPasskeysList();
  const changing = useIsMutating({ mutationKey: CHANGE_KEY }) > 0;
  const [open, setOpen] = useState<Open>(null);
  const [status, setStatus] = useState<string>();
  const [removedLabel, setRemovedLabel] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);

  function show(next: Open) {
    setStatus(undefined);
    setRemovedLabel(undefined);
    setOpen(next);
  }

  /** Closes the open form, whose focused button disappears: the focus goes to the section. */
  function close(nextStatus?: string) {
    setOpen(null);
    setStatus(nextStatus);
    heading.current?.focus();
  }

  /** Shows a change the API has confirmed at once, then reloads the list (a step-up changes it too). */
  function update(change: (items: PasskeyDtoOutput[]) => PasskeyDtoOutput[]) {
    const queryKey = getAdminPasskeysListQueryKey();
    queryClient.setQueryData<PasskeyListResponseDtoOutput>(
      queryKey,
      (list) => list && { items: change(list.items) },
    );
    void queryClient.invalidateQueries({ queryKey });
  }

  const items = passkeys.data?.items;

  return (
    <section aria-labelledby="passkeys-title">
      <h2 id="passkeys-title" ref={heading} tabIndex={-1}>
        {messages.security.passkeysTitle}
      </h2>
      <p>{messages.security.passkeysIntro}</p>
      <StatusMessage>{passkeys.isPending ? messages.common.loading : status}</StatusMessage>

      {removedLabel !== undefined && (
        <RemovedNotice
          label={removedLabel}
          signingOut={signingOut}
          onSignOutEverywhere={onSignOutEverywhere}
          onDismiss={() => {
            setRemovedLabel(undefined);
            heading.current?.focus();
          }}
        />
      )}

      {passkeys.isLoadingError && (
        <>
          <ErrorMessage>{errorMessage(passkeys.error)}</ErrorMessage>
          <Button
            isPending={passkeys.isFetching}
            pendingText={messages.common.pending}
            onPress={() => {
              // The button disappears while the list loads.
              heading.current?.focus();
              void passkeys.refetch();
            }}
          >
            {messages.common.retry}
          </Button>
        </>
      )}

      {items && (
        <ul>
          {items.map((passkey) => (
            <li key={passkey.id} className={CARD}>
              <h3 className="my-0">{passkey.label}</h3>
              <dl className="mt-2 mb-4 grid grid-cols-[auto_1fr] gap-x-3">
                <dt>{messages.security.created}</dt>
                <dd>{formatDateTime(passkey.createdAt)}</dd>
                <dt>{messages.security.lastUsed}</dt>
                <dd>
                  {passkey.lastUsedAt
                    ? formatDateTime(passkey.lastUsedAt)
                    : messages.security.neverUsed}
                </dd>
              </dl>
              {open?.name === "rename" && open.id === passkey.id ? (
                <RenameForm
                  passkey={passkey}
                  onCancel={() => close()}
                  onRenamed={(renamed) => {
                    close(format(messages.security.renamed, { label: renamed.label }));
                    update((all) => all.map((item) => (item.id === renamed.id ? renamed : item)));
                  }}
                />
              ) : open?.name === "remove" && open.id === passkey.id ? (
                <RemoveConfirmation
                  passkey={passkey}
                  onCancel={() => close()}
                  onRemoved={() => {
                    setOpen(null);
                    setRemovedLabel(passkey.label);
                    update((all) => all.filter((item) => item.id !== passkey.id));
                  }}
                />
              ) : (
                <Actions>
                  <Button
                    variant="secondary"
                    isPending={changing}
                    aria-label={format(messages.security.renameLabel, { label: passkey.label })}
                    onPress={() => show({ name: "rename", id: passkey.id })}
                  >
                    {messages.security.rename}
                  </Button>
                  {items.length > 1 && (
                    <Button
                      variant="secondary"
                      isPending={changing}
                      aria-label={format(messages.security.removeLabel, { label: passkey.label })}
                      onPress={() => show({ name: "remove", id: passkey.id })}
                    >
                      {messages.security.remove}
                    </Button>
                  )}
                </Actions>
              )}
            </li>
          ))}
        </ul>
      )}
      {items?.length === 1 && (
        <p className="my-2 text-text-muted">{messages.security.lastPasskey}</p>
      )}

      {open?.name === "add" ? (
        <AddPasskey
          onCancel={() => close()}
          onAdded={(added) => {
            close(format(messages.security.added, { label: added.label }));
            update((all) => [...all, added]);
          }}
        />
      ) : (
        <Button isPending={changing} onPress={() => show({ name: "add" })}>
          {messages.security.add}
        </Button>
      )}
    </section>
  );
}

function RenameForm({
  passkey,
  onCancel,
  onRenamed,
}: {
  passkey: PasskeyDtoOutput;
  onCancel: () => void;
  onRenamed: (passkey: PasskeyDtoOutput) => void;
}) {
  const form = useForm({
    resolver: zodResolver(RenameAdminPasskeyRequestSchema),
    defaultValues: { label: passkey.label },
  });
  const rename = useMutation({
    mutationKey: CHANGE_KEY,
    mutationFn: (label: string) => adminPasskeysRename(passkey.id, { label }),
    onSuccess: onRenamed,
  });
  const { setFocus } = form;
  useEffect(() => setFocus("label", { shouldSelect: true }), [setFocus]);

  return (
    <form
      noValidate
      onSubmit={(event) => void form.handleSubmit((v) => rename.mutate(v.label))(event)}
    >
      <FormTextField
        control={form.control}
        name="label"
        label={messages.passkeyForm.label}
        error={form.formState.errors.label && messages.passkeyForm.labelInvalid}
        autoComplete="off"
      />
      {rename.isError && <ErrorMessage>{errorMessage(rename.error)}</ErrorMessage>}
      <Actions>
        <Button type="submit" isPending={rename.isPending} pendingText={messages.common.pending}>
          {messages.common.save}
        </Button>
        <Button variant="secondary" isPending={rename.isPending} onPress={onCancel}>
          {messages.common.cancel}
        </Button>
      </Actions>
    </form>
  );
}

function RemoveConfirmation({
  passkey,
  onCancel,
  onRemoved,
}: {
  passkey: PasskeyDtoOutput;
  onCancel: () => void;
  onRemoved: () => void;
}) {
  const question = useRef<HTMLParagraphElement>(null);
  useEffect(() => question.current?.focus(), []);
  const remove = useMutation({
    mutationKey: CHANGE_KEY,
    mutationFn: () => withStepUp(() => adminPasskeysRemove(passkey.id)),
    onSuccess: onRemoved,
  });

  return (
    <div>
      <p ref={question} tabIndex={-1}>
        {format(messages.security.removeQuestion, { label: passkey.label })}
      </p>
      {remove.isError && <ErrorMessage>{errorMessage(remove.error)}</ErrorMessage>}
      <StatusMessage>{remove.isPending ? messages.security.removing : undefined}</StatusMessage>
      <Actions>
        <Button
          isPending={remove.isPending}
          pendingText={messages.common.pending}
          onPress={() => remove.mutate()}
        >
          {messages.security.removeConfirm}
        </Button>
        <Button variant="secondary" isPending={remove.isPending} onPress={onCancel}>
          {messages.common.cancel}
        </Button>
      </Actions>
    </div>
  );
}

/** Removing a passkey leaves the sessions opened with it: offers to end them (ADR-0006). */
function RemovedNotice({
  label,
  signingOut,
  onSignOutEverywhere,
  onDismiss,
}: SignOutEverywhereProps & { label: string; onDismiss: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <div className={CARD}>
      <h3 ref={title} tabIndex={-1} className="my-0">
        {format(messages.security.removedTitle, { label })}
      </h3>
      <p>{messages.security.removedOffer}</p>
      <Actions>
        <Button
          isPending={signingOut}
          pendingText={messages.common.pending}
          onPress={onSignOutEverywhere}
        >
          {messages.security.signOutEverywhere}
        </Button>
        <Button variant="secondary" onPress={onDismiss}>
          {messages.security.notNow}
        </Button>
      </Actions>
    </div>
  );
}

function AddPasskey({
  onCancel,
  onAdded,
}: {
  onCancel: () => void;
  onAdded: (passkey: PasskeyDtoOutput) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const add = useMutation({
    mutationKey: CHANGE_KEY,
    mutationFn: async (label: string) => {
      const options = await withStepUp(() => adminPasskeysRegistrationOptions());
      const credential = await createPasskey(options);
      // Again: the confirmation may expire while the passkey is created, e.g. over a QR code.
      return withStepUp(() => adminPasskeysRegister({ credential, label }));
    },
    onSuccess: onAdded,
  });

  return (
    <div>
      <h3 ref={title} tabIndex={-1}>
        {messages.security.addTitle}
      </h3>
      <p>{messages.security.addIntro}</p>
      <PasskeyForm
        pending={add.isPending}
        onSubmit={(label) => add.mutate(label)}
        error={
          add.isError && (
            <ErrorMessage>
              {add.error instanceof PasskeyError && add.error.reason === "alreadyRegistered"
                ? messages.security.alreadyRegistered
                : errorMessage(add.error)}
            </ErrorMessage>
          )
        }
      >
        <Button variant="secondary" isPending={add.isPending} onPress={onCancel}>
          {messages.common.cancel}
        </Button>
      </PasskeyForm>
    </div>
  );
}
