// The e-mails admins get (ADR-0006, notes #51): the code for a new device, and a notification for
// every new passkey and every code used. Texts are in src/i18n/uk.json; times in Europe/Warsaw.
import { Inject, Injectable, Logger } from "@nestjs/common";
import { BackgroundTasks } from "../background/background-tasks";
import { fillLines, messages } from "../i18n/messages";
import { MAIL_SENDER, type MailMessage, type MailSender } from "../mail/mail-sender";
import { SlidingWindowLimiter, type ReleaseSlot } from "../mail/sliding-window-limiter";
import { ADMIN_AUTH_OPTIONS, type AdminAuthOptions } from "./admin-auth.options";
import type { AdminRecord } from "./enrolment";
import { DEVICE_CODE_LIFETIME_MS } from "./session-policy";

/** The one key of the overall limit. */
const ALL_MAIL = "all";

const TIME_FORMAT = new Intl.DateTimeFormat("uk-UA", {
  timeZone: "Europe/Warsaw",
  dateStyle: "long",
  timeStyle: "short",
});

export interface SecurityEventDetails {
  at: Date;
  /** The short browser summary stored with the session, e.g. "Safari / iOS". */
  userAgent: string | null;
}

export interface PasskeyAddedDetails extends SecurityEventDetails {
  label: string;
}

/** A taken slot for one code e-mail. */
export type CodeMailSlot = ReleaseSlot;

@Injectable()
export class AdminMailer {
  private readonly logger = new Logger("AdminMail");
  private readonly codesPerAddress: SlidingWindowLimiter;
  private readonly overall: SlidingWindowLimiter;

  constructor(
    @Inject(MAIL_SENDER) private readonly sender: MailSender,
    @Inject(ADMIN_AUTH_OPTIONS) options: AdminAuthOptions,
    private readonly tasks: BackgroundTasks,
  ) {
    this.codesPerAddress = new SlidingWindowLimiter(options.mailLimits.codesPerAddress);
    this.overall = new SlidingWindowLimiter(options.mailLimits.overall);
  }

  /**
   * Takes the slots for one code e-mail to the admin; null when the per-address or the overall
   * limit is reached. Release the slot if the code is then not sent.
   */
  reserveCodeMail(admin: AdminRecord, now: Date): CodeMailSlot | null {
    const perAddress = this.codesPerAddress.tryTake(admin.email, now);
    if (!perAddress) {
      this.logger.warn(`device code not sent reason=address_limit admin=${admin.id}`);
      return null;
    }
    const overall = this.overall.tryTake(ALL_MAIL, now);
    if (!overall) {
      perAddress();
      this.logger.warn(`device code not sent reason=overall_limit admin=${admin.id}`);
      return null;
    }
    return () => {
      perAddress();
      overall();
    };
  }

  /** Sends the code; on failure the slot is given back and the error rethrown. */
  async sendDeviceCode(admin: AdminRecord, code: string, slot: CodeMailSlot): Promise<void> {
    const text = messages.mail.deviceCode;
    await this.send(
      "device_code",
      admin,
      {
        to: admin.email,
        subject: text.subject,
        text: this.body(text.lines, {
          code,
          minutes: DEVICE_CODE_LIFETIME_MS / 60_000,
        }),
      },
      slot,
    );
  }

  /** E-mails the admin about a new passkey, without waiting; never dropped by the limits. */
  notifyPasskeyAdded(admin: AdminRecord, details: PasskeyAddedDetails): void {
    const text = messages.mail.passkeyAdded;
    this.notify("passkey_added", admin, {
      to: admin.email,
      subject: text.subject,
      // Quoted, so the label (chosen by whoever enrolled) reads as a value, not as our text.
      text: this.body(text.lines, { ...this.eventValues(details), label: `«${details.label}»` }),
    });
  }

  /** E-mails the admin that a code was used, without waiting; never dropped by the limits. */
  notifyDeviceCodeUsed(admin: AdminRecord, details: SecurityEventDetails): void {
    const text = messages.mail.deviceCodeUsed;
    this.notify("device_code_used", admin, {
      to: admin.email,
      subject: text.subject,
      text: this.body(text.lines, this.eventValues(details)),
    });
  }

  /** E-mails the admin that new codes are blocked; once per lockout, never dropped by the limits. */
  notifyDeviceCodesLocked(admin: AdminRecord, lockedUntil: Date): void {
    const text = messages.mail.deviceCodesLocked;
    this.notify("device_codes_locked", admin, {
      to: admin.email,
      subject: text.subject,
      text: this.body(text.lines, { until: this.timeOf(lockedUntil) }),
    });
  }

  private notify(kind: string, admin: AdminRecord, message: MailMessage): void {
    this.tasks.run(`${kind} notification`, async () => {
      // Counted, so it narrows the room for codes, but a security notification is never dropped.
      const slot = this.overall.takeAlways(ALL_MAIL, new Date());
      await this.send(kind, admin, message, slot);
    });
  }

  private async send(
    kind: string,
    admin: AdminRecord,
    message: MailMessage,
    slot: ReleaseSlot,
  ): Promise<void> {
    try {
      await this.sender.send(message);
    } catch (error) {
      slot();
      throw error;
    }
    this.logger.log(`e-mail sent kind=${kind} admin=${admin.id}`);
  }

  private eventValues(details: SecurityEventDetails): Record<string, string> {
    return {
      time: this.timeOf(details.at),
      browser: details.userAgent ?? messages.mail.unknownBrowser,
    };
  }

  private timeOf(at: Date): string {
    return `${TIME_FORMAT.format(at)} (${messages.mail.timeZoneNote})`;
  }

  private body(lines: readonly string[], values: Record<string, string | number>): string {
    return `${fillLines(lines, values)}\n\n${messages.mail.signature}`;
  }
}
