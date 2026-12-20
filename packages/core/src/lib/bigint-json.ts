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
const BIGINT_STRING_PATTERN = /^-?\d+$/;

type BigIntTagged = { readonly [BIGINT_TAG]: string };

const isBigIntTagged = (value: unknown): value is BigIntTagged => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  return (
    keys.length === 1 &&
    keys[0] === BIGINT_TAG &&
    typeof record[BIGINT_TAG] === "string" &&
    BIGINT_STRING_PATTERN.test(record[BIGINT_TAG])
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
