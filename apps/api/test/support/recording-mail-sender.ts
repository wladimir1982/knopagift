// A MailSender for tests: keeps every message instead of sending it, and can fail on purpose.
import type { MailMessage, MailSender } from "../../src/mail/mail-sender";

export class RecordingMailSender implements MailSender {
  readonly sent: MailMessage[] = [];
  /** How many of the next sends fail, as a provider that is down would. */
  failNext = 0;

  send(message: MailMessage): Promise<void> {
    if (this.failNext > 0) {
      this.failNext -= 1;
      return Promise.reject(new Error("The test mail provider is down"));
    }
    this.sent.push(message);
    return Promise.resolve();
  }

  to(email: string): MailMessage[] {
    return this.sent.filter((message) => message.to === email);
  }
}

/** The 6-digit code in a device-code e-mail. */
export function codeIn(message: MailMessage | undefined): string {
  const code = /Ваш код: (\d{6})/.exec(message?.text ?? "")?.[1];
  if (!code) throw new Error("The e-mail carries no code");
  return code;
}
