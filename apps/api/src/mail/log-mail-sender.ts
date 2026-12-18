import { Logger } from "@nestjs/common";
import type { MailMessage, MailSender } from "./mail-sender";

/**
 * The local and test implementation: writes the message to the API log instead of sending it, so a
 * sign-in code is read from the log (ADR-0006, hosting constraint). In production nothing is logged
 * but the fact that no provider is configured: messages can carry codes, and logs are kept.
 */
export class LogMailSender implements MailSender {
  private readonly logger = new Logger("Mail");

  constructor(private readonly options: { isProduction: boolean }) {}

  send(message: MailMessage): Promise<void> {
    if (this.options.isProduction) {
      return Promise.reject(new Error("No e-mail provider is configured; the message was dropped"));
    }
    this.logger.log(
      `e-mail (not sent: no provider) to=${message.to} subject=${JSON.stringify(message.subject)}\n${message.text}`,
    );
    return Promise.resolve();
  }
}
