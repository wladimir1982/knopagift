// What the accessibility addon does not check, on every story (ADR-0012, accessibility baseline).
// Reduced motion is checked in src/styles/motion.test.ts: Storybook switches all motion off in tests.

const MIN_TARGET = 44;
const INTERACTIVE =
  "a[href], button, input, select, textarea, [role=option], [role=menuitem], [role=tab]";

/** Inputs that React Aria hides (1 × 1 px) are represented by the label around them. */
function targetOf(element: Element): Element {
  return element.matches("input[type=checkbox], input[type=radio]")
    ? (element.closest("label") ?? element)
    : element;
}

function isVisible(element: Element): boolean {
  const { width, height } = element.getBoundingClientRect();
  return (
    width > 1 &&
    height > 1 &&
    element.checkVisibility({ visibilityProperty: true }) &&
    // The hidden `<select>` of React Aria for autofill, and the page behind an open overlay.
    !element.closest("[aria-hidden=true]")
  );
}

const describe = (element: Element) =>
  `<${element.tagName.toLowerCase()}> "${(element.getAttribute("aria-label") ?? element.textContent).slice(0, 40)}"`;

function smallTargets(): string[] {
  const targets = new Set([...document.querySelectorAll(INTERACTIVE)].map(targetOf));
  return [...targets].filter(isVisible).flatMap((target) => {
    const { width, height } = target.getBoundingClientRect();
    // Half a pixel for rounding in the layout.
    return Math.min(width, height) < MIN_TARGET - 0.5
      ? [`${describe(target)} is ${width.toFixed(1)} × ${height.toFixed(1)} px, not 44 × 44`]
      : [];
  });
}

function overflow(): string[] {
  const { scrollWidth, clientWidth } = document.documentElement;
  const page =
    scrollWidth > clientWidth
      ? [`The page is ${scrollWidth} px wide in a ${clientWidth} px viewport`]
      : [];
  // Lists, menus and dialogs scroll by themselves, so the page does not show that they are too wide.
  const boxes = [...document.body.querySelectorAll("*")].filter(
    (element) =>
      isVisible(element) &&
      !element.matches("input, textarea") &&
      /auto|scroll/.test(getComputedStyle(element).overflowX) &&
      element.scrollWidth > element.clientWidth,
  );
  return [...page, ...boxes.map((element) => `${describe(element)} scrolls sideways`)];
}

/** Touch targets and horizontal scrolling. Throws with everything it found. */
export function checkStory(): void {
  const problems = [...smallTargets(), ...overflow()];
  if (problems.length > 0) throw new Error(problems.join("\n"));
}
