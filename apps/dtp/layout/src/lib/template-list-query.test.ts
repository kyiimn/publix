import { describe, expect, it } from 'vitest';
import { buildDocumentTemplateListQuery } from './template-list-query';

const parse = (query: string): URLSearchParams => new URLSearchParams(query);
const TITLE_UID = '11111111-1111-4111-8111-111111111111';

describe('buildDocumentTemplateListQuery', () => {
  it('includes titleUid and omits scope when titleUid is provided', () => {
    const params = parse(
      buildDocumentTemplateListQuery({ search: '', page: 2, limit: 10, titleUid: TITLE_UID }),
    );
    expect(params.get('titleUid')).toBe(TITLE_UID);
    expect(params.get('scope')).toBeNull();
    expect(params.get('page')).toBe('2');
    expect(params.get('limit')).toBe('10');
  });

  it('uses scope=all when titleUid is absent', () => {
    const params = parse(buildDocumentTemplateListQuery({ search: '', page: 1, limit: 20 }));
    expect(params.get('scope')).toBe('all');
    expect(params.get('titleUid')).toBeNull();
    expect(params.get('page')).toBe('1');
    expect(params.get('limit')).toBe('20');
  });

  it('omits search when empty and includes it when non-empty', () => {
    const empty = parse(
      buildDocumentTemplateListQuery({ search: '', page: 1, limit: 20, titleUid: TITLE_UID }),
    );
    expect(empty.get('search')).toBeNull();

    const nonEmpty = parse(
      buildDocumentTemplateListQuery({ search: 'A4', page: 1, limit: 20, titleUid: TITLE_UID }),
    );
    expect(nonEmpty.get('search')).toBe('A4');
  });
});
