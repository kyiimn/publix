import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PDF_OUTPUT_INTENT_PRESET_LABELS,
  SPOT_COLOR_POLICY_LABELS,
} from '@publix/dto';
import type { OutputPresetResponse } from '@publix/dtp-dto';
import { DataTable } from '@publix/ui';
import { columns } from './columns';

afterEach(() => {
  cleanup();
});

const makePreset = (
  overrides: Partial<OutputPresetResponse> = {},
): OutputPresetResponse => ({
  uid: '11111111-1111-4111-8111-111111111111',
  companyUid: 'comp-1',
  name: '기본 프리셋',
  enablePdf: false,
  enablePressPdf: true,
  enableTiff: false,
  enableCropMarks: false,
  enableBleedMarks: false,
  pdfTarget: null,
  pressPdfTarget: { type: 'LOCAL', filename: 'press.pdf', ftp_port: 21 },
  tiffTarget: null,
  pdfStandard: 'NONE',
  pdfx4OutputIntent: null,
  spotColorPolicy: 'convert-to-process',
  pdfx1aVersion: null,
  pdfx1aFlattenDpi: null,
  pdfx1aFlattenQuality: null,
  createdAt: '2026-12-27T00:00:00.000Z',
  updatedAt: '2026-12-27T00:00:00.000Z',
  ...overrides,
});

describe('output-preset columns', () => {
  it('renders PDF/X-1a:2001, PDF/X-4, and NONE labels with ICC intent and spot policy', () => {
    render(
      <DataTable
        columns={columns}
        data={[
          makePreset({
            uid: '11111111-1111-4111-8111-111111111111',
            name: 'X1A 프리셋',
            pdfStandard: 'PDFX1A',
            pdfx4OutputIntent: 'fogra39',
            spotColorPolicy: 'preserve',
            pdfx1aFlattenDpi: 300,
            pdfx1aFlattenQuality: 100,
          }),
          makePreset({
            uid: '22222222-2222-4222-8222-222222222222',
            name: 'X4 프리셋',
            pdfStandard: 'PDFX4',
            pdfx4OutputIntent: 'fogra39',
            spotColorPolicy: 'convert-to-process',
          }),
          makePreset({
            uid: '33333333-3333-4333-8333-333333333333',
            name: 'NONE 프리셋',
            pdfStandard: 'NONE',
            pdfx4OutputIntent: null,
            spotColorPolicy: 'convert-to-process',
          }),
          makePreset({
            uid: '44444444-4444-4444-8444-444444444444',
            name: 'X1A 2003 프리셋',
            pdfStandard: 'PDFX1A',
            pdfx1aVersion: '2003',
            pdfx4OutputIntent: 'fogra39',
            spotColorPolicy: 'preserve',
          }),
        ]}
        hidePagination
      />,
    );

    const x1aRow = screen.getByText('X1A 프리셋').closest('tr');
    const x4Row = screen.getByText('X4 프리셋').closest('tr');
    const noneRow = screen.getByText('NONE 프리셋').closest('tr');
    const x1a2003Row = screen.getByText('X1A 2003 프리셋').closest('tr');
    expect(x1aRow).not.toBeNull();
    expect(x4Row).not.toBeNull();
    expect(noneRow).not.toBeNull();
    expect(x1a2003Row).not.toBeNull();
    if (x1aRow === null || x4Row === null || noneRow === null || x1a2003Row === null) return;

    const fograLabel = PDF_OUTPUT_INTENT_PRESET_LABELS.fogra39;
    const preserveLabel = SPOT_COLOR_POLICY_LABELS.preserve;
    const convertLabel = SPOT_COLOR_POLICY_LABELS['convert-to-process'];
    expect(
      within(x1aRow).getByText(`PDF/X-1a:2001 (${fograLabel}, ${preserveLabel})`),
    ).toBeTruthy();
    expect(
      within(x1a2003Row).getByText(`PDF/X-1a:2003 (${fograLabel}, ${preserveLabel})`),
    ).toBeTruthy();
    expect(
      within(x4Row).getByText(`PDF/X-4 (${fograLabel}, ${convertLabel})`),
    ).toBeTruthy();
    expect(within(noneRow).getByText('없음')).toBeTruthy();
  });
});
