import { describe, expect, it } from 'vitest';
import { isoDateToPickerValue, pickerValueToIsoDate } from './date-picker';

describe('date picker value conversion', () => {
  it('converts ISO dates to yyyyMMdd values', (): void => {
    expect(isoDateToPickerValue('2027-01-15')).toBe('20270115');
    expect(isoDateToPickerValue('20270115')).toBe('20270115');
    expect(isoDateToPickerValue('')).toBe('');
  });

  it('converts yyyyMMdd values to ISO dates', (): void => {
    expect(pickerValueToIsoDate('20270115')).toBe('2027-01-15');
    expect(pickerValueToIsoDate('2027-01-15')).toBe('2027-01-15');
    expect(pickerValueToIsoDate('')).toBe('');
  });
});
