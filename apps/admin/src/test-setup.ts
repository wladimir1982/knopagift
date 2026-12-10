// jsdom does not implement scrolling; TanStack Router calls it on navigation.
window.scrollTo = () => {};
