import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { expect, screen } from "storybook/test";
import { PL, UK } from "./testing/story-texts.js";
import { Toasts, showToast, type ToastMessage } from "./toast.js";

const meta = { component: Toasts } satisfies Meta<typeof Toasts>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The messages are shown while the story is open. */
function Example({ messages }: { messages: ToastMessage[] }) {
  useEffect(() => {
    const closes = messages.map(showToast);
    return () => closes.forEach((close) => close());
  }, [messages]);
  return <Toasts />;
}

const story = (messages: ToastMessage[]): Story => ({
  render: () => <Example messages={messages} />,
  play: async () => {
    for (const { text } of messages) await expect(await screen.findByText(text)).toBeVisible();
  },
});

const undo = (label: string) => ({ label, onPress: () => {} });

export const Tones = story([
  { text: "Zapisano.", tone: "success" },
  { text: "Usunięto.", action: undo("Cofnij") },
  { text: "Nie udało się wysłać pliku.", tone: "danger" },
]);
export const LongPolish = story([{ text: PL.hint, action: undo(PL.action) }]);
export const LongUkrainian: Story = {
  ...story([{ text: UK.hint, action: undo(UK.action) }]),
  globals: { locale: "uk" },
};
