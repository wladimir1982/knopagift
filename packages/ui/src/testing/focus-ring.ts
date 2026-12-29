import { expect } from "storybook/test";

/** The element itself shows the focus indicator, also when a hidden input holds the focus. */
export async function expectFocusRing(element: Element | null): Promise<void> {
  if (!element) throw new Error("No element to check for a focus indicator");
  const { outlineStyle, outlineWidth } = getComputedStyle(element);
  await expect(outlineStyle).toBe("solid");
  await expect(parseFloat(outlineWidth)).toBeGreaterThanOrEqual(2);
}
