/**
 * jsdom lacks the browser `CSS` global; production code legitimately relies on
 * `CSS.escape` for id selectors. Install a minimal polyfill for tests only.
 */
const cssEscape = (value: string): string =>
  value.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);

if (typeof globalThis.CSS !== "object" || typeof globalThis.CSS?.escape !== "function") {
  Object.defineProperty(globalThis, "CSS", {
    value: { escape: cssEscape },
    configurable: true,
    writable: true,
  });
}
