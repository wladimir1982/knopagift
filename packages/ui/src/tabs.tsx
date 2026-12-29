"use client";

import {
  Tab as AriaTab,
  TabList as AriaTabList,
  TabPanel as AriaTabPanel,
  Tabs as AriaTabs,
  type TabListProps as AriaTabListProps,
  type TabPanelProps as AriaTabPanelProps,
  type TabProps as AriaTabProps,
  type TabsProps as AriaTabsProps,
} from "react-aria-components";

export type TabsProps = Pick<
  AriaTabsProps,
  "children" | "defaultSelectedKey" | "isDisabled" | "onSelectionChange" | "selectedKey"
>;

/** `Tabs` holds a `TabList` of `Tab`s and one `TabPanel` with the same `id` for each. */
export function Tabs(props: TabsProps) {
  return <AriaTabs {...props} className="flex min-w-0 flex-col gap-4" />;
}

export interface TabListProps extends Pick<AriaTabListProps<object>, "children"> {
  "aria-label": string;
}

/** On a narrow screen the tabs wrap to more lines: a scrolled-away tab would not be noticed. */
export function TabList(props: TabListProps) {
  return <AriaTabList {...props} className="flex flex-wrap border-b border-border" />;
}

export type TabProps = Pick<AriaTabProps, "children" | "id" | "isDisabled">;

export function Tab(props: TabProps) {
  return (
    <AriaTab
      {...props}
      className="flex min-h-target max-w-full min-w-target cursor-pointer items-center justify-center border-b-2 border-transparent px-4 py-2 wrap-anywhere text-text-muted transition-colors data-disabled:cursor-default data-disabled:opacity-60 data-focus-visible:outline-2 data-focus-visible:-outline-offset-2 data-focus-visible:outline-focus data-hovered:text-text data-selected:border-accent data-selected:font-semibold data-selected:text-text"
    />
  );
}

export type TabPanelProps = Pick<AriaTabPanelProps, "children" | "id" | "shouldForceMount">;

/** `shouldForceMount` keeps the fields of a hidden panel in the page, and what is typed in them. */
export function TabPanel(props: TabPanelProps) {
  return <AriaTabPanel {...props} className="min-w-0 data-inert:hidden" />;
}
