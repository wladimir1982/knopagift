import type { Meta, StoryObj } from "@storybook/react-vite";
import { AiLabel, Badge } from "./badge.js";
import { PL, UK } from "./testing/story-texts.js";

const meta = { component: Badge } satisfies Meta<typeof Badge>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Neutral: Story = { args: { children: "Szkic" } };
export const Accent: Story = { args: { children: "Nowość", tone: "accent" } };
export const Success: Story = { args: { children: "Opublikowany", tone: "success" } };
export const Danger: Story = { args: { children: "Błąd", tone: "danger" } };
export const LongPolish: Story = { args: { children: PL.label } };
export const LongUkrainian: Story = { args: { children: UK.label }, globals: { locale: "uk" } };

/** On a light and on a dark picture (ADR-0011). */
const aiLabel = (text: string): Story => ({
  args: { children: text },
  render: () => (
    <>
      {["linear-gradient(#ffffff, #cccccc)", "linear-gradient(#333333, #000000)"].map((picture) => (
        <div key={picture} style={{ background: picture, padding: "1rem" }}>
          <AiLabel>{text}</AiLabel>
        </div>
      ))}
    </>
  ),
});
export const AiLabelPolish = aiLabel("Wizualizacja AI");
export const AiLabelEnglish: Story = {
  ...aiLabel("AI visualisation"),
  globals: { locale: "en" },
};
export const AiLabelUkrainian: Story = {
  ...aiLabel("AI-візуалізація"),
  globals: { locale: "uk" },
};
