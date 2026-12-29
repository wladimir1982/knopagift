import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { Tab, TabList, TabPanel, Tabs } from "./tabs.js";
import { expectFocusRing } from "./testing/focus-ring.js";
import { PL, UK } from "./testing/story-texts.js";

const meta = { component: Tabs } satisfies Meta<typeof Tabs>;
export default meta;
type Story = StoryObj<typeof meta>;

const story = (label: string, tabs: string[], text: string): Story => ({
  render: () => (
    <Tabs>
      <TabList aria-label={label}>
        {tabs.map((tab, index) => (
          <Tab key={tab} id={tab} isDisabled={index === 2}>
            {tab}
          </Tab>
        ))}
      </TabList>
      {tabs.map((tab) => (
        <TabPanel key={tab} id={tab}>
          {tab}: {text}
        </TabPanel>
      ))}
    </Tabs>
  ),
});

export const Default: Story = {
  ...story("Języki", ["Polski", "English", "Українська"], "treść"),
  play: async ({ canvas }) => {
    await userEvent.tab();
    await expectFocusRing(canvas.getByRole("tab", { name: "Polski" }));
  },
};
export const LongPolish = story(PL.label, PL.options, PL.hint);
export const LongUkrainian: Story = {
  ...story(UK.label, UK.options, UK.hint),
  globals: { locale: "uk" },
};
