// The Markdown subset of product descriptions and stories (ADR-0017): paragraphs, **bold**,
// *italic*, bullet and numbered lists. The parser turns a text into a tree and refuses everything
// else, so a text is valid exactly when it parses, and the storefront renders the same tree without
// ever handling HTML.
//
// It follows CommonMark where the subset allows it, but is stricter where CommonMark would show
// stray markup as text: an asterisk without its pair is an error. A backslash before punctuation
// makes it an ordinary character: `\*`, `1\.`, `\#`. Everything that looks like an HTML entity is
// refused, known or not (`R&D;`). Indentation never makes a code block: the line is a paragraph.

export interface MarkdownText {
  type: "text";
  value: string;
}

export interface MarkdownBold {
  type: "bold";
  children: MarkdownInline[];
}

export interface MarkdownItalic {
  type: "italic";
  children: MarkdownInline[];
}

export type MarkdownInline = MarkdownText | MarkdownBold | MarkdownItalic;

export interface MarkdownParagraph {
  type: "paragraph";
  children: MarkdownInline[];
}

export interface MarkdownBulletList {
  type: "bulletList";
  /** The text of each item; items hold no other blocks. */
  items: MarkdownInline[][];
}

export interface MarkdownNumberedList {
  type: "numberedList";
  /** The number of the first item; the others follow it. */
  start: number;
  items: MarkdownInline[][];
}

export type MarkdownBlock = MarkdownParagraph | MarkdownBulletList | MarkdownNumberedList;

/** The whole text, in reading order. An empty text has no blocks. */
export type MarkdownDocument = MarkdownBlock[];

/** Why a text is refused; stable, so the admin can show its own message. */
export const MARKDOWN_ERROR_REASONS = [
  "heading",
  "quote",
  "code",
  "divider",
  "table",
  "nested_list",
  "empty_list_item",
  "link",
  "image",
  "html",
  "strikethrough",
  "underscore_emphasis",
  "line_break",
  "unpaired_asterisk",
] as const;

export type MarkdownErrorReason = (typeof MARKDOWN_ERROR_REASONS)[number];

export interface MarkdownError {
  reason: MarkdownErrorReason;
  /** The line of the text, from 1. For an unpaired asterisk, where its paragraph or item starts. */
  line: number;
}

export type MarkdownParseResult =
  { ok: true; document: MarkdownDocument } | { ok: false; error: MarkdownError };

/** U+2028 and U+2029 too: `.` in a regular expression stops at them like at a line feed. */
const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/;

export function parseMarkdown(text: string): MarkdownParseResult {
  try {
    return { ok: true, document: parseBlocks(text.split(LINE_BREAK)) };
  } catch (error) {
    if (error instanceof Refusal) {
      return { ok: false, error: { reason: error.reason, line: error.line } };
    }
    throw error;
  }
}

/** Leaves the recursion of the parser; never leaves this module. */
class Refusal extends Error {
  constructor(
    readonly reason: MarkdownErrorReason,
    readonly line: number,
  ) {
    super(reason);
  }
}

// ---------------------------------------------------------------------------------------------
// Blocks

/** One line of a paragraph or list item, without its indentation and list marker. */
interface SourceLine {
  text: string;
  line: number;
}

interface OpenParagraph {
  type: "paragraph";
  lines: SourceLine[];
}

interface OpenList {
  type: "bulletList" | "numberedList";
  start: number;
  /** Where the text of the last item starts: a block indented as far would belong to that item. */
  contentIndent: number;
  items: SourceLine[][];
}

/** Blocks outside the subset, by how their line starts. Tested without the indentation. */
const UNSUPPORTED_BLOCKS: readonly (readonly [RegExp, MarkdownErrorReason])[] = [
  [/^#{1,6}(?:\s|$)/, "heading"],
  [/^>/, "quote"],
  [/^(?:`{3}|~{3})/, "code"],
  // `---`, `***`, `___`, also with spaces between; and the line under a heading, `===`.
  [/^(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|={2,}|--)$/, "divider"],
  // The line under a table's header, such as `| --- | :-: |`.
  [/^(?:\|\s*:?-+:?\s*(?:\||$)|:?-+:?\s*\|)/, "table"],
  // A link definition: `[name]: address`.
  [/^\[[^\]]+\]:/, "link"],
];

const LIST_ITEM = /^(?:[-*+]|(\d{1,9})[.)])(?:\s+(.*))?$/;

function parseBlocks(lines: readonly string[]): MarkdownDocument {
  const document: MarkdownDocument = [];
  let open: OpenParagraph | OpenList | undefined;
  let afterBlank = false;

  const close = () => {
    if (open) document.push(finishBlock(open));
    open = undefined;
  };

  for (const [index, source] of lines.entries()) {
    const line = index + 1;
    const text = source.trim();
    if (text === "") {
      // A list goes on after a blank line if another item follows.
      if (open?.type === "paragraph") close();
      afterBlank = true;
      continue;
    }
    refuseUnsupportedBlock(text, line);
    const indent = indentOf(source);
    const item = LIST_ITEM.exec(text);
    const list = open && open.type !== "paragraph" ? open : undefined;

    if (item && startsItem(item, open, indent, afterBlank)) {
      if (list && indent >= list.contentIndent) throw new Refusal("nested_list", line);
      const content = item[2] ?? "";
      if (content === "") throw new Refusal("empty_list_item", line);
      refuseUnsupportedBlock(content, line);
      if (LIST_ITEM.test(content)) throw new Refusal("nested_list", line);
      const type = item[1] === undefined ? "bulletList" : "numberedList";
      const first = { text: content, line };
      // The marker and one space: `- ` or `10. `.
      const contentIndent = indent + (item[1] === undefined ? 2 : item[1].length + 2);
      if (list?.type === type) {
        list.items.push([first]);
        list.contentIndent = contentIndent;
      } else {
        close();
        open = { type, start: Number(item[1] ?? 1), contentIndent, items: [[first]] };
      }
    } else if (list && afterBlank) {
      // An indented paragraph after a blank line would belong to the item above.
      if (indent >= list.contentIndent) throw new Refusal("nested_list", line);
      close();
      open = { type: "paragraph", lines: [{ text, line }] };
    } else if (list) {
      list.items.at(-1)?.push({ text, line });
    } else if (open?.type === "paragraph") {
      open.lines.push({ text, line });
    } else {
      open = { type: "paragraph", lines: [{ text, line }] };
    }
    afterBlank = false;
  }
  close();
  return document;
}

/**
 * Inside a paragraph, or a bullet item whose wrapped lines are indented to its text, only the number 1
 * starts a list, as in CommonMark: a sentence wrapped before "2026. " stays a sentence.
 */
function startsItem(
  item: RegExpExecArray,
  open: OpenParagraph | OpenList | undefined,
  indent: number,
  afterBlank: boolean,
): boolean {
  const inSentence =
    !afterBlank &&
    (open?.type === "paragraph" || (open?.type === "bulletList" && indent >= open.contentIndent));
  return !inSentence || item[1] === undefined || Number(item[1]) === 1;
}

function finishBlock(block: OpenParagraph | OpenList): MarkdownBlock {
  switch (block.type) {
    case "paragraph":
      return { type: "paragraph", children: parseInline(block.lines) };
    case "bulletList":
      return { type: "bulletList", items: block.items.map(parseInline) };
    case "numberedList":
      return { type: "numberedList", start: block.start, items: block.items.map(parseInline) };
  }
}

function refuseUnsupportedBlock(text: string, line: number): void {
  for (const [pattern, reason] of UNSUPPORTED_BLOCKS) {
    if (pattern.test(text)) throw new Refusal(reason, line);
  }
}

/** The width of the leading white space; a tab counts as four. */
function indentOf(source: string): number {
  let width = 0;
  for (const character of source) {
    if (character === "\t") width += 4;
    else if (/\s/.test(character)) width += 1;
    else break;
  }
  return width;
}

// ---------------------------------------------------------------------------------------------
// Bold and italic

/** Markup outside the subset, tested at one position (sticky). */
const UNSUPPORTED_INLINE: readonly (readonly [RegExp, MarkdownErrorReason])[] = [
  [/`/y, "code"],
  [/!\[/y, "image"],
  [/\][([]/y, "link"],
  // An address on its own becomes a link in many renderers, so it is refused, not shown as text.
  [/<?https?:\/\//iy, "link"],
  [/(?<![\p{L}\p{N}])www\./iuy, "link"],
  [/<[a-z/!?]/iy, "html"],
  [/&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/iy, "html"],
  [/~~/y, "strikethrough"],
  [/\\$/y, "line_break"],
  // `_so_`; a `_` inside a word or on its own is an ordinary character.
  [/(?<![\p{L}\p{N}_])_+(?=[^\s_])/uy, "underscore_emphasis"],
];

const ESCAPED = /\\([!-/:-@[-`{-~])/y;

type Emphasis = "bold" | "italic";

/** An emphasis whose closing asterisks were not reached yet. */
interface OpenEmphasis {
  type: Emphasis;
  children: MarkdownInline[];
  /** Where its run of asterisks starts: `***` opens two at once. */
  run: number;
}

const WIDTH: Record<Emphasis, number> = { bold: 2, italic: 1 };

/** The lines are joined with spaces: a single line break has no meaning in Markdown. */
function parseInline(lines: readonly SourceLine[]): MarkdownInline[] {
  for (const { text, line } of lines) refuseUnsupportedInline(text, line);

  const source = lines.map(({ text }) => text).join(" ");
  const unpaired = () => new Refusal("unpaired_asterisk", lines[0]?.line ?? 1);
  const root: MarkdownInline[] = [];
  const stack: OpenEmphasis[] = [];
  const children = () => stack.at(-1)?.children ?? root;

  let position = 0;
  while (position < source.length) {
    const escaped = matchAt(ESCAPED, source, position);
    if (escaped) {
      addText(children(), escaped[1] ?? "");
      position += escaped[0].length;
      continue;
    }
    if (source[position] !== "*") {
      addText(children(), source[position] ?? "");
      position += 1;
      continue;
    }

    const run = position;
    while (source[position] === "*") position += 1;
    const canOpen = isSolid(source[position]);
    const canClose = isSolid(source[run - 1]);
    let left = position - run;
    // One asterisk with spaces around it, as in "2 * 3", is text; `** so **` is a mistake.
    if (left === 1 && !canOpen && !canClose) {
      addText(children(), "*");
      continue;
    }
    if (left > 3) throw unpaired();

    while (left > 0) {
      if (canClose) sortTripleRun(stack, left);
      const top = stack.at(-1);
      if (canClose && top && (left === WIDTH[top.type] || left === 3)) {
        stack.pop();
        children().push({ type: top.type, children: top.children });
        left -= WIDTH[top.type];
      } else if (canOpen) {
        const type: Emphasis = left === 1 ? "italic" : "bold";
        if (stack.some((emphasis) => emphasis.type === type)) throw unpaired();
        stack.push({ type, children: [], run });
        left -= WIDTH[type];
      } else {
        throw unpaired();
      }
    }
  }
  if (stack.length > 0) throw unpaired();
  return root;
}

/**
 * `***a** b*` and `***a* b**` start the same, so which of the two is the inner one is only known
 * at the first closing run: swap them when the outer one closes first.
 */
function sortTripleRun(stack: readonly OpenEmphasis[], closing: number): void {
  const inner = stack.at(-1);
  const outer = stack.at(-2);
  if (!inner || outer?.run !== inner.run) return;
  if (closing === WIDTH[outer.type]) {
    [inner.type, outer.type] = [outer.type, inner.type];
  }
}

function refuseUnsupportedInline(text: string, line: number): void {
  let position = 0;
  while (position < text.length) {
    const escaped = matchAt(ESCAPED, text, position);
    if (escaped) {
      position += escaped[0].length;
      continue;
    }
    for (const [pattern, reason] of UNSUPPORTED_INLINE) {
      if (matchAt(pattern, text, position)) throw new Refusal(reason, line);
    }
    position += 1;
  }
}

function matchAt(sticky: RegExp, text: string, position: number): RegExpExecArray | null {
  sticky.lastIndex = position;
  return sticky.exec(text);
}

function isSolid(character: string | undefined): boolean {
  return character !== undefined && /\S/.test(character);
}

function addText(children: MarkdownInline[], value: string): void {
  const last = children.at(-1);
  if (last?.type === "text") last.value += value;
  else children.push({ type: "text", value });
}
