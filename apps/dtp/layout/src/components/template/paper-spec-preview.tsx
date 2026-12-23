import type { ReactElement } from 'react';
import type { DocumentSpec } from '@publix/layout-editor';
import { Label } from '@publix/ui';

const MAX_PREVIEW_WIDTH_PX = 300;
const MAX_PREVIEW_HEIGHT_PX = 360;
const COMPACT_MAX_PREVIEW_WIDTH_PX = 210;
const COMPACT_MAX_PREVIEW_HEIGHT_PX = 250;

// Print-simulation colors — these simulate a physical paper sheet (white paper,
// ink-black trim) and are intentionally theme-independent: they must not shift
// with light/dark mode, so they stay fixed literals rather than semantic tokens.
const BLEED_BACKGROUND = '#e5e7eb'; // area outside the trimmed page
const BLEED_BORDER = '#9ca3af'; // dashed bleed guide
const PAPER_BACKGROUND = '#ffffff'; // the physical sheet
const TRIM_BORDER = '#111827'; // printed trim edge (ink)
const EDITABLE_BORDER = '#2563eb'; // editable-area guide
const COLUMN_BORDER = 'rgba(37, 99, 235, 0.35)'; // column gutter guide

type PaperSpecPreviewProps = {
  spec: DocumentSpec;
  compact?: boolean;
  error?: string | null;
};

export const PaperSpecPreview = ({
  spec,
  compact = false,
  error = null,
}: PaperSpecPreviewProps): ReactElement => {
  const maxWidth = compact ? COMPACT_MAX_PREVIEW_WIDTH_PX : MAX_PREVIEW_WIDTH_PX;
  const maxHeight = compact ? COMPACT_MAX_PREVIEW_HEIGHT_PX : MAX_PREVIEW_HEIGHT_PX;
  const containerWidth = compact ? 220 : 340;
  const containerHeight = compact ? 280 : 420;

  const totalWidth = spec.width + spec.bleedLeft + spec.bleedRight;
  const totalHeight = spec.height + spec.bleedTop + spec.bleedBottom;
  const scale =
    totalWidth > 0 && totalHeight > 0
      ? Math.min(maxWidth / totalWidth, maxHeight / totalHeight)
      : 1;
  const editableWidth = spec.width - spec.paddingLeft - spec.paddingRight;
  const columnCount = spec.columns.length;

  return (
    <div className="flex flex-col gap-2" data-testid="paper-spec-preview">
      <Label className="text-sm font-medium">미리보기</Label>
      <div
        className="flex items-center justify-center rounded border bg-muted/40 p-3"
        style={{ width: `${String(containerWidth)}px`, height: `${String(containerHeight)}px` }}
      >
        <div
          style={{
            position: 'relative',
            width: `${String(Math.max(1, totalWidth * scale))}px`,
            height: `${String(Math.max(1, totalHeight * scale))}px`,
            backgroundColor: BLEED_BACKGROUND,
            border: `1px dashed ${BLEED_BORDER}`,
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: `${String(spec.bleedLeft * scale)}px`,
              top: `${String(spec.bleedTop * scale)}px`,
              width: `${String(Math.max(1, spec.width * scale))}px`,
              height: `${String(Math.max(1, spec.height * scale))}px`,
              backgroundColor: PAPER_BACKGROUND,
              border: `1px solid ${TRIM_BORDER}`,
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: `${String((spec.bleedLeft + spec.paddingLeft) * scale)}px`,
              top: `${String((spec.bleedTop + spec.paddingTop) * scale)}px`,
              width: `${String(Math.max(1, editableWidth * scale))}px`,
              height: `${String(
                Math.max(1, (spec.height - spec.paddingTop - spec.paddingBottom) * scale),
              )}px`,
              border: `1px dashed ${EDITABLE_BORDER}`,
            }}
          >
            {spec.columns.map((columnWidth, index) => {
              const offset = spec.columns
                .slice(0, index)
                .reduce((sum, width) => sum + width + spec.gap, 0);
              return (
                <div
                  key={index}
                  style={{
                    position: 'absolute',
                    left: `${String(offset * scale)}px`,
                    top: 0,
                    width: `${String(Math.max(1, columnWidth * scale))}px`,
                    bottom: 0,
                    border: `1px solid ${COLUMN_BORDER}`,
                  }}
                />
              );
            })}
          </div>
        </div>
      </div>
      <div className="text-xs text-muted-foreground" style={{ width: `${String(containerWidth)}px` }}>
        <div className={compact ? 'flex flex-col gap-0.5' : 'flex justify-between gap-4'}>
          <span>
            재단 <span className="font-mono">{spec.width}×{spec.height}</span>mm
          </span>
          <span>
            도련{' '}
            <span className="font-mono">
              {spec.bleedTop}/{spec.bleedRight}/{spec.bleedBottom}/{spec.bleedLeft}
            </span>
            mm
          </span>
        </div>
        <div className={compact ? 'flex flex-col gap-0.5' : 'flex justify-between gap-4'}>
          <span>
            여백{' '}
            <span className="font-mono">
              {spec.paddingTop}/{spec.paddingRight}/{spec.paddingBottom}/{spec.paddingLeft}
            </span>
            mm
          </span>
          <span>
            단 <span className="font-mono">{columnCount}</span>개 · 편집 가능{' '}
            <span className="font-mono">{editableWidth.toFixed(1)}</span>mm
          </span>
        </div>
        {error !== null && <p className="pt-1 text-destructive">{error}</p>}
      </div>
    </div>
  );
};
