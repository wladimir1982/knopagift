// Tells the storefront which cached pages changed (ADR-0002). The tags are named in
// packages/contracts; which ones a write affects is decided in storefront-tags.ts.
import { Inject, Injectable, Logger } from "@nestjs/common";
import { BackgroundTasks } from "../background/background-tasks";

/** The port: E3 implements it with the storefront's `POST /api/revalidate`. */
export interface StorefrontRevalidator {
  revalidate(tags: readonly string[]): Promise<void>;
}

export const STOREFRONT_REVALIDATOR = Symbol("STOREFRONT_REVALIDATOR");

/** Until E3 wires the storefront's endpoint: writes the tags to the log. */
export class LogStorefrontRevalidator implements StorefrontRevalidator {
  private readonly logger = new Logger("StorefrontRevalidator");

  revalidate(tags: readonly string[]): Promise<void> {
    this.logger.log(`revalidate tags=${tags.join(",")}`);
    return Promise.resolve();
  }
}

@Injectable()
export class StorefrontCache {
  constructor(
    @Inject(STOREFRONT_REVALIDATOR) private readonly revalidator: StorefrontRevalidator,
    private readonly background: BackgroundTasks,
  ) {}

  /**
   * Call after the transaction has committed: earlier, the storefront could cache the old data
   * again. The request does not wait, and a failed call never fails the write; cached pages also
   * expire on their own (ADR-0002, safety net).
   */
  changed(tags: ReadonlySet<string>): void {
    if (tags.size === 0) return;
    const sorted = [...tags].sort();
    this.background.run("storefront revalidation", () => this.revalidator.revalidate(sorted));
  }
}
