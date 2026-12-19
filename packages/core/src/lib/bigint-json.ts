/**
 * BigInt-safe JSON serialization / deserialization.
 *
 * Wire format: { "__bigint__": "<value_as_string>" }
 *
 * @example
 *   bigintJson.stringify({ id: 9007199254740993n, name: 'Alice' })
 *   // → '{"id":{"__bigint__":"9007199254740993"},"name":"Alice"}'
 *
 *   bigintJson.parse<{ id: bigint; name: string }>('...')
 *   // → { id: 9007199254740993n, name: 'Alice' }
 */

const BIGINT_TAG = "__bigint__" as const;

type BigIntTagged = { readonly [BIGINT_TAG]: string };

const isBigIntTagged = (value: unknown): value is BigIntTagged => {
  return (
    typeof value === "object" &&
    value !== null &&
    BIGINT_TAG in value &&
    typeof (value as Record<string, unknown>)[BIGINT_TAG] === "string"
  );
};

const replacer = (_key: string, value: unknown): unknown => {
  return typeof value === "bigint"
    ? { [BIGINT_TAG]: value.toString() }
    : value;
};

const reviver = (_key: string, value: unknown): unknown => {
  return isBigIntTagged(value) ? BigInt(value[BIGINT_TAG]) : value;
};

export const bigintJson = {
  /**
   * Serializes a value to JSON string. bigint values are encoded as tagged objects.
   * Drop-in replacement for JSON.stringify where bigint fields may be present.
   */
  stringify: (value: unknown, space?: number): string => {
    return JSON.stringify(value, replacer, space);
  },

  /**
   * Parses a JSON string. Tagged objects are restored as bigint values.
   * Drop-in replacement for JSON.parse where bigint fields may be present.
   */
  parse: <T = unknown>(text: string): T => {
    return JSON.parse(text, reviver) as T;
  },
} as const;
