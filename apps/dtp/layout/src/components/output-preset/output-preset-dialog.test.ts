import { describe, expect, it } from 'vitest';
import { buildOutputPresetPayload, type OutputPresetForm } from './output-preset-dialog';
import { formatEnabledFlags, formatOutputTarget } from './columns';

const emptyTarget = (): OutputPresetForm['pdfTarget'] => ({
  enabled: false,
  type: 'LOCAL',
  filename: '',
  ftp_host: '',
  ftp_port: '21',
  ftp_user: '',
  ftp_passwd: '',
});

const baseForm = (): OutputPresetForm => ({
  name: '기본 프리셋',
  enablePdf: false,
  enablePressPdf: false,
  enableTiff: false,
  enableCropMarks: false,
  enableBleedMarks: false,
  pdfTarget: emptyTarget(),
  pressPdfTarget: emptyTarget(),
  tiffTarget: emptyTarget(),
});

describe('output preset helpers', () => {
  it('rejects an empty name', (): void => {
    const result = buildOutputPresetPayload({ ...baseForm(), name: ' ' });
    expect(result.ok).toBe(false);
  });

  it('rejects enabling press PDF and TIFF together', (): void => {
    const result = buildOutputPresetPayload({ ...baseForm(), enablePressPdf: true, enableTiff: true });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('동시에');
  });

  it('requires a filename for an enabled target', (): void => {
    const form = baseForm();
    form.pdfTarget = { ...emptyTarget(), enabled: true };
    const result = buildOutputPresetPayload(form);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('파일명');
  });

  it('validates FTP port range for FTP targets', (): void => {
    const form = baseForm();
    form.pressPdfTarget = {
      ...emptyTarget(),
      enabled: true,
      type: 'FTP',
      filename: 'press.pdf',
      ftp_port: '70000',
    };
    const result = buildOutputPresetPayload(form);
    expect(result.ok).toBe(false);
  });

  it('builds null targets when disabled and FTP details when enabled', (): void => {
    const form: OutputPresetForm = {
      ...baseForm(),
      enablePdf: true,
      enablePressPdf: true,
      enableCropMarks: true,
      pdfTarget: { ...emptyTarget(), enabled: true, filename: 'book.pdf' },
      pressPdfTarget: {
        enabled: true,
        type: 'FTP',
        filename: 'press.pdf',
        ftp_host: 'ftp.example.com',
        ftp_port: '2121',
        ftp_user: 'user',
        ftp_passwd: 'secret',
      },
    };
    const result = buildOutputPresetPayload(form);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.pdfTarget).toEqual({
      type: 'LOCAL',
      filename: 'book.pdf',
      ftp_port: 21,
    });
    expect(result.payload.pressPdfTarget).toEqual({
      type: 'FTP',
      filename: 'press.pdf',
      ftp_host: 'ftp.example.com',
      ftp_port: 2121,
      ftp_user: 'user',
      ftp_passwd: 'secret',
    });
    expect(result.payload.tiffTarget).toBeNull();
  });

  it('formats enabled flags and output targets for table columns', (): void => {
    expect(
      formatEnabledFlags({
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: true,
        enableBleedMarks: false,
      }),
    ).toBe('인쇄 PDF, 재단선');
    expect(
      formatEnabledFlags({
        enablePdf: false,
        enablePressPdf: false,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
      }),
    ).toBe('—');
    expect(formatOutputTarget({ type: 'LOCAL', filename: 'a.pdf', ftp_port: 21 })).toBe('LOCAL: a.pdf');
    expect(formatOutputTarget(null)).toBe('—');
  });
});
