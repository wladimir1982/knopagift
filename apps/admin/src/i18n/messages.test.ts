import {
  AVAILABILITIES,
  MEDIA_FAILURE_REASONS,
  PRODUCT_STATUSES,
  STOCK_MOVEMENT_REASONS,
} from "@knopagift/contracts";
import { describe, expect, it } from "vitest";
import { messages } from "./messages";

describe("messages", () => {
  it.each(STOCK_MOVEMENT_REASONS)("name the stock movement reason %s", (reason) => {
    expect(messages.stockMovementReasons[reason]).toBeTruthy();
  });

  it.each(PRODUCT_STATUSES)("name the product status %s and its filter", (status) => {
    expect(messages.productStatuses[status]).toBeTruthy();
    expect(messages.products.filters.statuses[status]).toBeTruthy();
  });

  it.each(AVAILABILITIES)("name the availability %s", (availability) => {
    expect(messages.availabilities[availability]).toBeTruthy();
  });

  it("write AI in Latin letters, as docs/plan.md says", () => {
    expect(JSON.stringify(messages)).not.toContain("ШІ");
  });

  it.each(MEDIA_FAILURE_REASONS)("name the media failure reason %s", (reason) => {
    expect(messages.mediaFailureReasons[reason]).toBeTruthy();
  });
});
