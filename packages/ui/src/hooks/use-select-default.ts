import * as React from 'react';

/**
 * Auto-select the first option when the current value is empty.
 *
 * @param value - Current selected value (string)
 * @param setValue - State setter for the value
 * @param options - Array of option objects with a `value` key
 *
 * @example
 * const [edition, setEdition] = React.useState('');
 * useSelectDefault(edition, setEdition, editions);
 */
export function useSelectDefault<T extends { value: string }>(
  value: string,
  setValue: React.Dispatch<React.SetStateAction<string>>,
  options: readonly T[],
): void {
  React.useEffect(() => {
    if ((value === '' || value === null || value === undefined) && options.length > 0) {
      setValue(options[0]!.value);
    }
  }, [value, setValue, options]);
}