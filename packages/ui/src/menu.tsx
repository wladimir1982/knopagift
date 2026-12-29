"use client";

import { cva } from "class-variance-authority";
import {
  Menu as AriaMenu,
  MenuItem as AriaMenuItem,
  Popover,
  type MenuItemProps as AriaMenuItemProps,
  type MenuProps as AriaMenuProps,
} from "react-aria-components";
import { OPTION, POPOVER } from "./options.js";

/** Holds a `Button` and the `Menu` it opens. */
export { MenuTrigger, type MenuTriggerProps } from "react-aria-components";

export type MenuProps = Pick<
  AriaMenuProps<object>,
  "aria-label" | "children" | "disabledKeys" | "onAction" | "onClose"
>;

/** Actions behind one button, for example on a row of a list. */
export function Menu(props: MenuProps) {
  return (
    <Popover className={POPOVER}>
      <AriaMenu {...props} />
    </Popover>
  );
}

export interface MenuItemProps extends Pick<
  AriaMenuItemProps,
  "id" | "href" | "isDisabled" | "onAction"
> {
  children: string;
  variant?: "default" | "danger";
}

const item = cva(OPTION, { variants: { variant: { default: "", danger: "text-danger" } } });

export function MenuItem({ variant = "default", children, ...props }: MenuItemProps) {
  return (
    <AriaMenuItem {...props} textValue={children} className={item({ variant })}>
      {children}
    </AriaMenuItem>
  );
}
