"use client";

import { useId } from "react";
import { DropZone, FileTrigger, Text, isFileDropItem } from "react-aria-components";
import { sortFiles, type SortedFiles } from "./accepted-files.js";
import { Button } from "./button.js";

export interface FileDropZoneProps {
  label: string;
  hint?: string;
  /** The button that opens the file dialog; on a phone also the camera and the gallery. */
  buttonLabel: string;
  /** MIME types, groups such as "image/*" and extensions such as ".heic". Empty: any file. */
  accept?: readonly string[];
  allowsMultiple?: boolean;
  isDisabled?: boolean;
  /**
   * Called once for each choice or drop. `rejected` holds files outside `accept`, and those after
   * the first when only one is allowed: tell the person about them.
   */
  onFiles: (files: SortedFiles) => void;
}

/** Takes files by drag and drop, from the clipboard (paste) or with a button. Folders and dropped text are ignored. */
export function FileDropZone({
  label,
  hint,
  buttonLabel,
  accept = [],
  allowsMultiple = false,
  isDisabled = false,
  onFiles,
}: FileDropZoneProps) {
  const hintId = useId();

  function take(files: File[]) {
    if (files.length === 0) return;
    const { accepted, rejected } = sortFiles(files, accept);
    onFiles(
      allowsMultiple
        ? { accepted, rejected }
        : { accepted: accepted.slice(0, 1), rejected: [...rejected, ...accepted.slice(1)] },
    );
  }

  return (
    <DropZone
      isDisabled={isDisabled}
      onDrop={(event) => {
        void Promise.all(event.items.filter(isFileDropItem).map((item) => item.getFile())).then(
          take,
        );
      }}
      className="flex min-w-0 flex-col items-center gap-3 rounded-card border-2 border-dashed border-border-strong bg-surface-raised p-6 text-center wrap-anywhere transition-colors data-disabled:opacity-60 data-drop-target:border-accent data-drop-target:bg-highlight data-focus-visible:outline-2 data-focus-visible:outline-offset-2 data-focus-visible:outline-focus"
    >
      <Text slot="label" className="font-semibold">
        {label}
      </Text>
      {hint && (
        <span id={hintId} className="text-sm text-text-muted">
          {hint}
        </span>
      )}
      <FileTrigger
        acceptedFileTypes={accept}
        allowsMultiple={allowsMultiple}
        onSelect={(files) => take([...(files ?? [])])}
      >
        <Button
          variant="secondary"
          isDisabled={isDisabled}
          aria-describedby={hint ? hintId : undefined}
        >
          {buttonLabel}
        </Button>
      </FileTrigger>
    </DropZone>
  );
}
