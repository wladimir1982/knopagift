import { describe, expect, it } from "vitest";
import { parseMarkdown, type MarkdownInline } from "./index.js";

const text = (value: string): MarkdownInline => ({ type: "text", value });
const bold = (...children: MarkdownInline[]): MarkdownInline => ({ type: "bold", children });
const italic = (...children: MarkdownInline[]): MarkdownInline => ({ type: "italic", children });

function parsed(source: string) {
  const result = parseMarkdown(source);
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.error)}`);
  return result.document;
}

/** The inline nodes of a text that is one paragraph. */
function inline(source: string): MarkdownInline[] {
  const [block, ...rest] = parsed(source);
  expect(rest).toEqual([]);
  if (block?.type !== "paragraph") throw new Error("Not a paragraph");
  return block.children;
}

describe("parseMarkdown: blocks", () => {
  it("splits paragraphs at blank lines and joins the lines of one", () => {
    expect(parsed("First\nline\r\n\r\n \n  Second")).toEqual([
      { type: "paragraph", children: [text("First line")] },
      { type: "paragraph", children: [text("Second")] },
    ]);
    expect(parsed("")).toEqual([]);
    expect(parsed(" \n\n")).toEqual([]);
  });

  it("reads bullet and numbered lists, also right after a paragraph", () => {
    expect(parsed("In the box:\n- a *b*\n* c\n  goes on\n\n+ d\n\nEnd")).toEqual([
      { type: "paragraph", children: [text("In the box:")] },
      {
        type: "bulletList",
        items: [[text("a "), italic(text("b"))], [text("c goes on")], [text("d")]],
      },
      { type: "paragraph", children: [text("End")] },
    ]);
    expect(parsed("3. a\n4) b\n- c")).toEqual([
      { type: "numberedList", start: 3, items: [[text("a")], [text("b")]] },
      { type: "bulletList", items: [[text("c")]] },
    ]);
  });

  it("accepts a list that is indented as a whole", () => {
    expect(parsed("  - a\n  - b")).toEqual([
      { type: "bulletList", items: [[text("a")], [text("b")]] },
    ]);
  });

  it("allows an item that is indented less than the text of the one above", () => {
    expect(parsed("1. a\n  2. b")).toEqual([
      { type: "numberedList", start: 1, items: [[text("a")], [text("b")]] },
    ]);
  });

  it("starts a numbered list after a bullet list at any number", () => {
    expect(parsed("- a\n2. b")).toEqual([
      { type: "bulletList", items: [[text("a")]] },
      { type: "numberedList", start: 2, items: [[text("b")]] },
    ]);
  });

  it("treats Unicode line separators as line breaks", () => {
    expect(parsed("- a\u2028- b\u2029c")).toEqual([
      { type: "bulletList", items: [[text("a")], [text("b c")]] },
    ]);
  });

  it("keeps a number at the start of a wrapped line in its sentence", () => {
    expect(inline("Made in\n2026. By hand")).toEqual([text("Made in 2026. By hand")]);
    expect(parsed("- Made in\n  2026. By hand")).toEqual([
      { type: "bulletList", items: [[text("Made in 2026. By hand")]] },
    ]);
  });
});

describe("parseMarkdown: bold and italic", () => {
  it.each<[string, MarkdownInline[]]>([
    ["a **b** c", [text("a "), bold(text("b")), text(" c")]],
    ["**b**, (*i*)", [bold(text("b")), text(", ("), italic(text("i")), text(")")]],
    ["**a *b* c**", [bold(text("a "), italic(text("b")), text(" c"))]],
    ["*a **b** c*", [italic(text("a "), bold(text("b")), text(" c"))]],
    ["***a***", [bold(italic(text("a")))]],
    ["***a** b*", [italic(bold(text("a")), text(" b"))]],
    ["***a* b**", [bold(italic(text("a")), text(" b"))]],
    ["*a***b**", [italic(text("a")), bold(text("b"))]],
    ["**a\nb**", [bold(text("a b"))]],
  ])("reads %j", (source, expected) => {
    expect(inline(source)).toEqual(expected);
  });

  it.each([
    ["2 * 3 = 6", "2 * 3 = 6"],
    [String.raw`\*note, \# and \[x\]\(y\)`, "*note, # and [x](y)"],
    [String.raw`1\. Not a list`, "1. Not a list"],
    [String.raw`a\b`, String.raw`a\b`],
    ["snake_case, 5 > 3, a < b, <3, #1, [x] & co; ~5 cm", undefined],
    ["Кіт — «Кнопа» 🎁 10 % | 5", undefined],
  ])("keeps %j as text", (source, expected) => {
    expect(inline(source)).toEqual([text(expected ?? source)]);
  });
});

describe("parseMarkdown: everything else is refused", () => {
  it.each([
    ["# Title", "heading"],
    ["Title\n===", "divider"],
    ["Title\n--", "divider"],
    ["> quote", "quote"],
    ["```\ncode\n```", "code"],
    ["~~~\ncode\n~~~", "code"],
    ["a `b`", "code"],
    ["---", "divider"],
    ["* * *", "divider"],
    ["___", "divider"],
    ["| a | b |\n| --- | --- |", "table"],
    ["a | b\n--- | ---", "table"],
    ["- a\n  - b", "nested_list"],
    ["- a\n\t1. b", "nested_list"],
    ["- - a", "nested_list"],
    ["- a\n\n  second paragraph", "nested_list"],
    ["- a\n-", "empty_list_item"],
    ["- # a", "heading"],
    ["[a](https://example.com)", "link"],
    ["[a][b]", "link"],
    ["[a]: /b", "link"],
    ["see https://example.com", "link"],
    ["<https://example.com>", "link"],
    ["see www.example.com", "link"],
    ["![a](b.jpg)", "image"],
    ["<b>a</b>", "html"],
    ["a<br/>b", "html"],
    ["<!-- a -->", "html"],
    ["a&nbsp;b &#60;", "html"],
    ["~~a~~", "strikethrough"],
    ["_a_", "underscore_emphasis"],
    ["__a__", "underscore_emphasis"],
    ["a\\\nb", "line_break"],
    ["** a **", "unpaired_asterisk"],
    ["a **** b", "unpaired_asterisk"],
    ["**a", "unpaired_asterisk"],
    ["a**", "unpaired_asterisk"],
    ["*a**", "unpaired_asterisk"],
    ["**a*", "unpaired_asterisk"],
    ["**a **b** c**", "unpaired_asterisk"],
    ["****a****", "unpaired_asterisk"],
    ["*a\n\nb*", "unpaired_asterisk"],
  ])("%j: %s", (source, reason) => {
    expect(parseMarkdown(source)).toMatchObject({ ok: false, error: { reason } });
  });

  it("names the line", () => {
    expect(parseMarkdown("a\n\nb\n<i>c</i>")).toEqual({
      ok: false,
      error: { reason: "html", line: 4 },
    });
  });

  it("stays fast on long hostile texts", () => {
    const started = Date.now();
    for (const part of ["*", "* ", "a*b", "**a ", "_", "[", "- ", "\\", "&a", "| ", "-", " \n"]) {
      parseMarkdown(part.repeat(10_000));
    }
    parseMarkdown(`- ${" ".repeat(40_000)}x\u2028y`);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
