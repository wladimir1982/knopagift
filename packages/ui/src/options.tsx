"use client";

// The list inside Select and ComboBox. Not exported from the package, except the option's type.
import { ListBox, ListBoxItem, Popover } from "react-aria-components";
import { CheckIcon } from "./icons.js";

export interface Option<Id extends string = string> {
  id: Id;
  label: string;
  isDisabled?: boolean;
}

/** Everything that opens over the page: lists and menus. As wide as its trigger at least. */
export const POPOVER =
  "min-w-(--trigger-width) overflow-auto rounded-card border border-border bg-surface-raised p-1 text-text shadow-overlay transition-opacity duration-fast data-entering:opacity-0 data-exiting:opacity-0";

/** One line of a list or a menu. The outline is inside: the list would cut it off. */
export const OPTION =
  "flex min-h-target cursor-pointer items-center gap-2 rounded-control px-3 py-2 wrap-anywhere data-disabled:cursor-default data-disabled:opacity-60 data-focused:bg-highlight data-focus-visible:outline-2 data-focus-visible:-outline-offset-2 data-focus-visible:outline-focus";

/** As wide as its field: long options wrap. A combo box filters its options and passes them itself. */
export function OptionList({ options }: { options?: readonly Option[] }) {
  return (
    <Popover className={`${POPOVER} w-(--trigger-width)`}>
      <ListBox<Option> {...(options && { items: options })}>
        {({ id, label, isDisabled = false }) => (
          <ListBoxItem id={id} textValue={label} isDisabled={isDisabled} className={OPTION}>
            {({ isSelected }) => (
              <>
                <span className="min-w-0 grow">{label}</span>
                {isSelected && <CheckIcon />}
              </>
            )}
          </ListBoxItem>
        )}
      </ListBox>
    </Popover>
  );
}
