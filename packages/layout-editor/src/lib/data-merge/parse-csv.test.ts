import { describe, it, expect } from 'vitest';
import { parseCsv } from './parse-csv';

describe('parseCsv', (): void => {
  it.each([
    ['comma', ','],
    ['tab', '\t'],
    ['semicolon', ';'],
  ])('auto-detects a %s delimiter', (_name, delimiter): void => {
    expect(parseCsv(`name${delimiter}city\nAda${delimiter}London\nLin${delimiter}Taipei`)).toEqual({
      fields: ['name', 'city'],
      records: [{ name: 'Ada', city: 'London' }, { name: 'Lin', city: 'Taipei' }],
    });
  });

  it('prefers consistent column counts over more frequent separators', (): void => {
    expect(parseCsv('name;notes\nAda;red,green,blue\nLin;orange,yellow')).toEqual({
      fields: ['name', 'notes'],
      records: [{ name: 'Ada', notes: 'red,green,blue' }, { name: 'Lin', notes: 'orange,yellow' }],
    });
  });

  it.each([
    ['name;note,tag\nAda;hello,first', ['name', 'note,tag']],
    ['name;note,tag\tcity\nAda;hello,first\tLondon', ['name;note,tag', 'city']],
  ] as const)('prefers tabs, then semicolons, then commas on ties: %j', (text, fields): void => {
    expect(parseCsv(text).fields).toEqual(fields);
  });

  it('uses the manual delimiter instead of the auto-detected one', (): void => {
    expect(parseCsv('name;note,tag\nAda;hello,first', { delimiter: ',' })).toEqual({
      fields: ['name;note', 'tag'],
      records: [{ 'name;note': 'Ada;hello', tag: 'first' }],
    });
  });

  it('preserves delimiters and newlines inside quoted fields', (): void => {
    expect(parseCsv('"name;alias",notes\n"Ada;A",hello\n"Lin;L","first, line\nsecond line"')).toEqual({
      fields: ['name;alias', 'notes'],
      records: [
        { 'name;alias': 'Ada;A', notes: 'hello' },
        { 'name;alias': 'Lin;L', notes: 'first, line\nsecond line' },
      ],
    });
  });

  it('decodes doubled quotes inside a quoted field', (): void => {
    expect(parseCsv('name,notes\nAda,"She said ""hello"""').records).toEqual([
      { name: 'Ada', notes: 'She said "hello"' },
    ]);
  });

  it('strips a BOM at the start but preserves a BOM inside a value', (): void => {
    expect(parseCsv('\uFEFF"name",city\n\uFEFFAda,London')).toEqual({
      fields: ['name', 'city'],
      records: [{ name: '\uFEFFAda', city: 'London' }],
    });
  });

  it.each([
    ['CRLF', '\r\n'],
    ['CR', '\r'],
  ])('normalizes %s within and between rows', (_name, newline): void => {
    expect(parseCsv(`name,notes${newline}Ada,"first${newline}second"${newline}`).records).toEqual([
      { name: 'Ada', notes: 'first\nsecond' },
    ]);
  });

  it('keeps duplicate headers in order but uses the last value per record', (): void => {
    expect(parseCsv('name,city,name\nAda,London,Augusta')).toEqual({
      fields: ['name', 'city', 'name'],
      records: [{ name: 'Augusta', city: 'London' }],
    });
  });

  it('pads missing columns and ignores extra columns', (): void => {
    expect(parseCsv('name,city\nAda\nLin,Taipei,unused').records).toEqual([
      { name: 'Ada', city: '' },
      { name: 'Lin', city: 'Taipei' },
    ]);
  });

  it('skips fully empty rows but preserves rows with an empty first field', (): void => {
    expect(parseCsv('\nname,city\n\n,""\n,London\nAda,\n').records).toEqual([
      { name: '', city: 'London' },
      { name: 'Ada', city: '' },
    ]);
  });

  it('returns no fields or records for empty input', (): void => {
    expect(parseCsv('')).toEqual({ fields: [], records: [] });
  });

  it('returns ordered fields and no records for header-only input', (): void => {
    expect(parseCsv('name,city')).toEqual({ fields: ['name', 'city'], records: [] });
  });
});
