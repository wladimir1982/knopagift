import { Injectable, Logger, type OnApplicationShutdown } from "@nestjs/common";

/**
 * Work a request starts but does not wait for, such as sending an e-mail. Every failure is caught
 * and logged, so a task can never become an unhandled rejection; shutting down waits for the tasks
 * still running, and tests wait for them with idle().
 */
@Injectable()
export class BackgroundTasks implements OnApplicationShutdown {
  private readonly logger = new Logger("BackgroundTasks");
  private readonly running = new Set<Promise<void>>();

  /** Starts `task` now; `name` identifies it in the log when it fails. */
  run(name: string, task: () => Promise<unknown>): void {
    const promise = Promise.resolve()
      .then(task)
      .then(
        () => undefined,
        (error: unknown) => {
          // A stack trace, never the message's content: the error must not carry a code.
          this.logger.error(`${name} failed`, error instanceof Error ? error.stack : String(error));
        },
      )
      .finally(() => this.running.delete(promise));
    this.running.add(promise);
  }

  /** Resolves when every task started so far, and every task they started, has finished. */
  async idle(): Promise<void> {
    while (this.running.size > 0) {
      await Promise.all(this.running);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.idle();
  }
}
