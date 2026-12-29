export interface SortedFiles {
  accepted: File[];
  rejected: File[];
}

/**
 * Sorts files by an `accept` list: MIME types ("image/png"), groups ("image/*") and extensions
 * (".heic"). The browser applies the list only in its file dialog, where a person can switch it off,
 * and never to dropped files. The extension matters because a system may not know a file's type.
 */
export function sortFiles(files: readonly File[], accept: readonly string[]): SortedFiles {
  const matches = (file: File) =>
    accept.length === 0 ||
    accept.some((entry) => {
      const rule = entry.toLowerCase();
      if (rule === "*/*") return true;
      if (rule.startsWith(".")) return file.name.toLowerCase().endsWith(rule);
      const type = file.type.toLowerCase();
      return rule.endsWith("/*") ? type.startsWith(rule.slice(0, -1)) : type === rule;
    });
  return {
    accepted: files.filter(matches),
    rejected: files.filter((file) => !matches(file)),
  };
}
