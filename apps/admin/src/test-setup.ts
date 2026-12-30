import { configure } from "@testing-library/react";

// jsdom does not implement scrolling; TanStack Router calls it on navigation.
window.scrollTo = () => {};

// Pages are loaded on demand: the first one of a test file may take longer than the default second on
// a busy machine.
configure({ asyncUtilTimeout: 5_000 });
