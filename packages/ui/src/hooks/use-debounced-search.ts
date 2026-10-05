import * as React from 'react';

export interface UseDebouncedSearchOptions {
  /** The current search value from URL params — synced back to local state when it changes */
  value: string;
  /** Called with the debounced value after `delay` ms of inactivity */
  onDebouncedChange: (debouncedValue: string) => void;
  /** Debounce delay in milliseconds. Default: 1000 */
  delay?: number;
}

export function useDebouncedSearch({
  value,
  onDebouncedChange,
  delay = 1000,
}: UseDebouncedSearchOptions): {
  inputValue: string;
  setInputValue: (value: string) => void;
} {
  const [inputValue, setInputValue] = React.useState(value);

  // Sync local input when the URL search param changes (e.g. browser back/forward)
  React.useEffect(() => {
    setInputValue(value);
  }, [value]);

  // Debounce: call onDebouncedChange after `delay` ms of inactivity
  React.useEffect(() => {
    const timer = setTimeout(() => {
      if (inputValue !== value) {
        onDebouncedChange(inputValue);
      }
    }, delay);

    return () => clearTimeout(timer);
  }, [inputValue, delay, onDebouncedChange, value]);

  return { inputValue, setInputValue };
}