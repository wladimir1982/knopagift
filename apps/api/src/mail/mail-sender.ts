// The mail-sending port (ADR-0006, notes #51). The transactional e-mail provider comes after #20;
// until then LogMailSender writes each message to the API log.

export const MAIL_SENDER = Symbol("MAIL_SENDER");

/** A plain-text e-mail. Never logged in production: it can carry a sign-in code. */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface MailSender {
  /** Resolves once the provider accepted the message; rejects when it was not sent. */
  send(message: MailMessage): Promise<void>;
}
