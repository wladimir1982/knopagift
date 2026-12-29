import type { Meta, StoryObj } from "@storybook/react-vite";
import { ThemeSwitch } from "./theme-switch.js";

const meta = { component: ThemeSwitch } satisfies Meta<typeof ThemeSwitch>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Polish: Story = {
  args: { labels: { legend: "Motyw", light: "Jasny", dark: "Ciemny", system: "Systemowy" } },
};
export const LongUkrainian: Story = {
  args: {
    labels: {
      legend: "Приклад надзвичайно довгої назви перемикача теми",
      light: "Завжди світла тема",
      dark: "Завжди темна тема",
      system: "Така сама, як у налаштуваннях пристрою",
    },
  },
  globals: { locale: "uk" },
};
