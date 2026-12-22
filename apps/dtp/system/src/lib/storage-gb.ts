export const BYTES_PER_GB = 1_000_000_000n;

const GB_FRACTION_DIGITS = 9;

export const gbToBytes = (gb: string): bigint => {
  const [whole = '0', fraction = ''] = gb.split('.');
  return (
    BigInt(whole) * BYTES_PER_GB +
    BigInt(fraction.padEnd(GB_FRACTION_DIGITS, '0'))
  );
};

export const formatBytesAsGb = (bytes: bigint): string => {
  const whole = bytes / BYTES_PER_GB;
  const remainder = bytes % BYTES_PER_GB;
  if (remainder === 0n) return whole.toString();
  const fraction = remainder
    .toString()
    .padStart(GB_FRACTION_DIGITS, '0')
    .replace(/0+$/, '');
  return `${whole.toString()}.${fraction}`;
};
