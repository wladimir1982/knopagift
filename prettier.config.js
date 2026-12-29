import shared from "@knopagift/config/prettier";

export default {
  ...shared,
  // Sorts Tailwind classes (ADR-0012). It knows our classes only from the CSS with our `@theme`.
  plugins: ["prettier-plugin-tailwindcss"],
  tailwindStylesheet: "./packages/ui/src/styles/index.css",
};
