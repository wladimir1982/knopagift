import { Global, Module, type DynamicModule } from "@nestjs/common";
import { BackgroundTasks } from "../background/background-tasks";
import { MAIL_SENDER, type MailSender } from "./mail-sender";

/**
 * The mail port and the background tasks that send mail without a request waiting for it. Global:
 * any module can send mail through MAIL_SENDER.
 */
@Global()
@Module({})
export class MailModule {
  static forRoot(options: { sender: MailSender }): DynamicModule {
    return {
      module: MailModule,
      providers: [{ provide: MAIL_SENDER, useValue: options.sender }, BackgroundTasks],
      exports: [MAIL_SENDER, BackgroundTasks],
    };
  }
}
