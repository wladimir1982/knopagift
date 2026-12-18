import { Injectable, Logger, type BeforeApplicationShutdown } from "@nestjs/common";

/**
 * Work a request starts but does not wait for, such as sending an e-mail. Every failure is caught
 * and logged, so a task can never become an unhandled rejection; shutting down waits for the tasks
 * still running, and tests wait for them with idle().
 *
 * The log names the task and the error's class and code only. An error's message and stack can
 * carry what the task worked with: Drizzle puts the query parameters (an e-mail address) in it, and
 * a mail provider could quote the message (a code).
 */
@Injectable()
export class BackgroundTasks implements BeforeApplicationShutdown {
  private readonly logger = new Logger("BackgroundTasks");
  private readonly running = new Set<Promise<void>>();

  /** Starts `task` now; `name` identifies it in the log when it fails. */
  run(name: string, task: () => Promise<unknown>): void {
    const promise = Promise.resolve()
      .then(task)
      .then(
        () => undefined,
        (error: unknown) => {
          this.logger.error(`${name} failed error=${describeError(error)}`);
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

  /**
   * Before, not on, application shutdown: every module's "before" hook runs before any
   * onApplicationShutdown, so the database pool (closed in one) is still open for the tasks.
   */
  async beforeApplicationShutdown(): Promise<void> {
    await this.idle();
  }
}

/** The error's class and, when it has one, its code (a PostgreSQL SQLSTATE, a Node error code). */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const code = codeOf(error) ?? (error.cause instanceof Error ? codeOf(error.cause) : undefined);
  return code ? `${error.name} code=${code}` : error.name;
}

function codeOf(error: Error): string | undefined {
  const { code } = error as { code?: unknown };
  return typeof code === "string" && /^[\w.-]{1,64}$/.test(code) ? code : undefined;
}
