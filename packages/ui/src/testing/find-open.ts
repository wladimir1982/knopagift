import { expect, screen, waitFor } from "storybook/test";

/** An overlay that has finished opening, so that contrast is not measured while it fades in. */
export async function findOpen(role: "listbox" | "menu" | "dialog" | "alertdialog") {
  const overlay = await screen.findByRole(role);
  await waitFor(() => expect(overlay).toBeVisible());
  await waitFor(() => expect(document.querySelector("[data-entering]")).toBeNull());
  await Promise.all(document.getAnimations().map((animation) => animation.finished));
  return overlay;
}
