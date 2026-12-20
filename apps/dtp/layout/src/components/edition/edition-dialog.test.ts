import { describe, expect, it } from 'vitest';
import { buildEditionPayload, buildForkPayload, type EditionForm, type ForkForm } from './edition-dialog';
import { formatBindingType, formatEditionStatus } from './columns';

const baseForm = (): EditionForm => ({
  titleUid: '11111111-1111-4111-8111-111111111111',
  name: '초판',
  dueDate: '',
  printRun: '',
  outputPresetUid: '',
  editionNo: '',
  printingNo: '',
  isbn13: '',
  volumeNo: '',
  issueNo: '',
  coverDate: '',
  trimWidthMm: '',
  trimHeightMm: '',
  bindingType: '',
  paperThicknessMm: '',
  boardThicknessMm: '',
});

const baseFork = (): ForkForm => ({
  forkReason: 'REPRINT',
  name: '재쇄 2쇄',
  editionNo: '',
  printingNo: '',
  isbn13: '',
  volumeNo: '',
  issueNo: '',
  coverDate: '',
});

describe('edition formatting', () => {
  it('maps status and binding labels', (): void => {
    expect(formatEditionStatus('DRAFT')).toBe('초안');
    expect(formatEditionStatus('IN_REVIEW')).toBe('검토 중');
    expect(formatEditionStatus('APPROVED')).toBe('승인됨');
    expect(formatEditionStatus('PUBLISHED')).toBe('발행됨');
    expect(formatEditionStatus('ARCHIVED')).toBe('보관됨');
    expect(formatBindingType('PERFECT')).toBe('무선철');
    expect(formatBindingType('SADDLE_STITCH')).toBe('중철');
    expect(formatBindingType('HARDCOVER')).toBe('양장');
    expect(formatBindingType(null)).toBe('—');
  });
});

describe('buildEditionPayload', () => {
  it('rejects a BOOK edition without printingNo', (): void => {
    const result = buildEditionPayload(baseForm(), 'BOOK');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.printingNo).toBeTruthy();
  });

  it('rejects a MAGAZINE edition without issueNo', (): void => {
    const result = buildEditionPayload(baseForm(), 'MAGAZINE');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.issueNo).toBeTruthy();
  });

  it('builds BOOK create/update payloads with date and numeric fields', (): void => {
    const form: EditionForm = {
      ...baseForm(),
      dueDate: '2027-01-15',
      printRun: '3000',
      printingNo: '2',
      editionNo: '1',
      isbn13: '9781234567897',
      trimWidthMm: '152',
      trimHeightMm: '225.5',
      bindingType: 'PERFECT',
    };
    const result = buildEditionPayload(form, 'BOOK');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.create).toMatchObject({
      titleUid: form.titleUid,
      publicationType: 'BOOK',
      name: '초판',
      printRun: 3000,
      printingNo: 2,
      editionNo: 1,
      isbn13: '9781234567897',
      trimWidthMm: 152,
      trimHeightMm: 225.5,
      bindingType: 'PERFECT',
    });
    expect(result.create.dueDate).toBeInstanceOf(Date);
    expect(result.update).not.toHaveProperty('titleUid');
    expect(result.update).not.toHaveProperty('publicationType');
    expect(result.update).not.toHaveProperty('issueNo');
    expect(result.update).not.toHaveProperty('volumeNo');
  });

  it('builds MAGAZINE payloads without BOOK-only fields and includes coverDate Date', (): void => {
    const form: EditionForm = {
      ...baseForm(),
      volumeNo: '5',
      issueNo: '12',
      coverDate: '2027-03-01',
    };
    const result = buildEditionPayload(form, 'MAGAZINE');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.create).toMatchObject({ publicationType: 'MAGAZINE', volumeNo: 5, issueNo: 12 });
    expect(result.create.coverDate).toBeInstanceOf(Date);
    expect(result.update).not.toHaveProperty('printingNo');
    expect(result.update).not.toHaveProperty('editionNo');
    expect(result.update).not.toHaveProperty('isbn13');
  });

  it('rejects invalid ISBN-13 and negative-free numeric text', (): void => {
    const badIsbn = buildEditionPayload({ ...baseForm(), printingNo: '1', isbn13: '123' }, 'BOOK');
    expect(badIsbn.ok).toBe(false);
    if (!badIsbn.ok) expect(badIsbn.errors.isbn13).toBeTruthy();

    const badNumber = buildEditionPayload(
      { ...baseForm(), printingNo: '1', trimWidthMm: '-5' },
      'BOOK',
    );
    expect(badNumber.ok).toBe(false);
    if (!badNumber.ok) expect(badNumber.errors.trimWidthMm).toBeTruthy();
  });
});

describe('buildForkPayload', () => {
  it('builds a BOOK fork payload with optional book fields', (): void => {
    const result = buildForkPayload(
      { ...baseFork(), printingNo: '2', editionNo: '1', isbn13: '9781234567897' },
      'BOOK',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload).toEqual({
      forkReason: 'REPRINT',
      name: '재쇄 2쇄',
      printingNo: 2,
      editionNo: 1,
      isbn13: '9781234567897',
    });
  });

  it('builds a MAGAZINE fork payload with coverDate Date', (): void => {
    const result = buildForkPayload(
      { ...baseFork(), forkReason: 'REVISION', volumeNo: '3', issueNo: '4', coverDate: '2027-04-01' },
      'MAGAZINE',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.forkReason).toBe('REVISION');
    expect(result.payload.volumeNo).toBe(3);
    expect(result.payload.issueNo).toBe(4);
    expect(result.payload.coverDate).toBeInstanceOf(Date);
    expect(result.payload).not.toHaveProperty('printingNo');
  });

  it('rejects an empty name', (): void => {
    const result = buildForkPayload({ ...baseFork(), name: '   ' }, 'BOOK');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.name).toBeTruthy();
  });
});
