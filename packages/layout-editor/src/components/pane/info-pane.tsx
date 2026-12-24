import * as React from 'react';
import {
  Button,
  cn,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@publix/ui';
import {
  ChevronDown,
  ChevronRight,
  Columns3,
  Crosshair,
  Frame,
  Layers,
  Minus,
  MousePointer2,
  MoveDiagonal2,
  RotateCw,
  Ruler,
  Settings2,
  SquareDashed,
  SquareDashedMousePointer,
  type LucideIcon,
} from 'lucide-react';
import type { DocumentData } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';
import { useEditorFeatures } from '../features/features-context';
import { CUSTOM_PRESET_VALUE, findPresetName } from '../frame';
import {
  resolveInfoDocumentSpec,
  resolveInfoPageLabel,
  useInfoTracking,
  type InfoDocumentSpec,
  type InfoFrameContent,
  type InfoFrameSize,
  type InfoPoint,
  type InfoSpecTarget,
  type InfoTracking,
} from '../info';
import { useEditorPanelState } from '../panel/panels-state-context';
import type { GuideDragPreview } from '../ruler';
import { frameRoleLabel } from './frame-tree-constants';

/** `LayoutEditor`가 정보 패널에 공급하는 값. */
export type InfoPaneHostProps = InfoSpecTarget & {
  /** 캔버스 스크롤 컨테이너 — 마우스 위치 추적 범위. */
  scrollRef: React.RefObject<HTMLElement | null>;
  previewScale: number;
  /** 끌고 있는 안내선. */
  guideDrag: GuideDragPreview | null;
  /** 면(마스터 편집 중이면 슬롯) 설정을 연다. 없으면 버튼을 표시하지 않는다. */
  onEditSpec?: (pageId: string) => void;
};

export type InfoPaneProps = InfoPaneHostProps & {
  pageData?: DocumentData | undefined;
  /** 사이드바 열림 여부 — 접혀 있으면 추적을 멈춘다. */
  sidebarOpen: boolean;
};

/** `EditorMetadata.panelStates.info`에 저장하는 접기 상태. */
type InfoPanelPersistedState = { contentOpen?: boolean; specOpen?: boolean };

const MM_FRACTION_DIGITS = 2;
const EMPTY_VALUE = '—';
const MIXED_VALUE = '혼합';
const EMPTY_CONTENT_HINT = '텍스트나 화상 프레임을 하나 선택하면 표시됩니다.';

const formatNumber = (value: number): string => {
  if (!Number.isFinite(value)) return EMPTY_VALUE;
  const text = value.toFixed(MM_FRACTION_DIGITS);
  return Number(text) === 0 ? (0).toFixed(MM_FRACTION_DIGITS) : text;
};
const formatSize = (value: number | null): string => (value === null ? MIXED_VALUE : formatNumber(value));

type ReadoutRow = readonly [label: string, value: string];
/** 칸 높이가 상태에 따라 변하지 않도록 한 칸은 최대 두 줄이다. */
type ReadoutRows = readonly [ReadoutRow] | readonly [ReadoutRow, ReadoutRow];
type Readout = { title: string; icon: LucideIcon; rows: ReadoutRows; note?: string | null };

/** 상태 줄과 계기판 아래 두 칸에 표시할 대상. */
type InfoSubject = {
  icon: LucideIcon;
  label: string;
  /** 그리는 중·안내선 끄는 중이면 `true` — 강조색으로 표시한다. */
  live: boolean;
  primary: Readout;
  secondary: Readout;
};

const pointRows = (point: InfoPoint | null | undefined): ReadoutRows => [
  ['X', point ? formatNumber(point.xMm) : EMPTY_VALUE],
  ['Y', point ? formatNumber(point.yMm) : EMPTY_VALUE],
];
const sizeReadout = (width: string, height: string): Readout => ({
  title: '크기', icon: MoveDiagonal2, rows: [['너비', width], ['높이', height]],
});
const lengthReadout = (length: string): Readout => ({ title: '길이', icon: Ruler, rows: [['길이', length]] });
const gridReadout = (grid: { columns: number; lines: number } | null): Readout => ({
  title: '배치',
  icon: Columns3,
  rows: [['단', grid ? String(grid.columns) : EMPTY_VALUE], ['행', grid ? String(grid.lines) : EMPTY_VALUE]],
});

const resolveGuideSubject = (guide: GuideDragPreview): InfoSubject => {
  const { axis, offsetMm, pxPerMm, pageRect } = guide;
  const lengthMm = pxPerMm > 0
    ? axis === 'x'
      ? pageRect.height / pxPerMm + guide.bleedTop + guide.bleedBottom
      : pageRect.width / pxPerMm + guide.bleedLeft + guide.bleedRight
    : Number.NaN;
  return {
    icon: Ruler,
    label: axis === 'x' ? '세로 안내선' : '가로 안내선',
    live: true,
    primary: { title: '위치', icon: Crosshair, rows: [[axis === 'x' ? 'X' : 'Y', formatNumber(offsetMm)]] },
    secondary: lengthReadout(formatNumber(lengthMm)),
  };
};

/** 지금 조작 중인 대상을 고른다 — 그리는 중 > 안내선 > 선택 프레임 > 없음. */
const resolveInfoSubject = (
  insertPreview: InfoTracking['insertPreview'],
  guideDrag: GuideDragPreview | null,
  frameSize: InfoFrameSize | null,
): InfoSubject => {
  if (insertPreview?.kind === 'line') {
    return {
      icon: Minus,
      label: '직선 그리는 중',
      live: true,
      primary: lengthReadout(formatNumber(insertPreview.lengthMm)),
      secondary: { title: '각도', icon: RotateCw, rows: [['각도', `${formatNumber(insertPreview.angleDeg)}°`]] },
    };
  }
  if (insertPreview) {
    return {
      icon: SquareDashed,
      label: '그리는 중',
      live: true,
      primary: sizeReadout(formatNumber(insertPreview.widthMm), formatNumber(insertPreview.heightMm)),
      secondary: gridReadout(insertPreview.grid ?? null),
    };
  }
  if (guideDrag) return resolveGuideSubject(guideDrag);
  if (frameSize === null) {
    return {
      icon: MousePointer2,
      label: '선택 없음',
      live: false,
      primary: sizeReadout(EMPTY_VALUE, EMPTY_VALUE),
      secondary: gridReadout(null),
    };
  }
  const { count, isLine, role, widthMm, heightMm, grid, rotationDeg } = frameSize;
  const size = isLine ? lengthReadout(formatSize(widthMm)) : sizeReadout(formatSize(widthMm), formatSize(heightMm));
  const rotationNote = rotationDeg === 0
    ? null
    : `회전 ${rotationDeg === null ? MIXED_VALUE : `${formatNumber(rotationDeg)}°`}`;
  const singleLabel = isLine ? '직선' : frameRoleLabel(role ?? undefined);
  return {
    icon: count > 1 ? Layers : isLine ? Minus : Frame,
    label: count > 1 ? `${count}개 선택` : singleLabel,
    live: false,
    primary: { ...size, note: rotationNote },
    secondary: gridReadout(grid),
  };
};

type ReadoutCellProps = Readout & { live?: boolean };

const ReadoutCell = ({ title, icon: Icon, rows, note, live = false }: ReadoutCellProps): React.ReactElement => {
  const titleId = React.useId();
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-1 bg-card px-2.5 py-2">
      <div className="flex h-4 min-w-0 items-center gap-1 text-[11px] leading-4 text-muted-foreground">
        <Icon aria-hidden="true" className={cn('size-3.5 shrink-0', live && 'text-primary')} />
        <h3 id={titleId} className="shrink-0">{title}</h3>
        {note ? <span className="ml-auto truncate" title={note}>{note}</span> : null}
      </div>
      {/* 값이 한 줄이어도 두 줄 높이를 유지하고, 산스·모노 기준선 차이로 흔들리지 않게 items-center를 쓴다. */}
      <dl className="grid grid-rows-2 gap-y-0.5 text-xs leading-4">
        {rows.map(([label, value]) => (
          <div key={label} className="flex h-4 min-w-0 items-center justify-between gap-2">
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd
              className={cn('truncate font-mono tabular-nums', live ? 'text-primary' : 'text-foreground')}
              title={value === EMPTY_VALUE ? undefined : value}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
};

type ContentRow = readonly [label: string, value: string, isProblem?: boolean];

const formatCount = (count: number): string => count.toLocaleString('ko-KR');

const resolveContentRows = (content: InfoFrameContent): readonly ContentRow[] => {
  if (content.kind === 'text') {
    const { frameChars, totalChars, oversetChars, isThreaded, isHiddenThreaded } = content;
    const oversetText = oversetChars === null
      ? (isHiddenThreaded ? '숨김' : '이어짐')
      : `${formatCount(oversetChars)}자`;
    return [
      ['프레임', `${formatCount(frameChars)}자`],
      [isThreaded ? '스토리' : '전체', `${formatCount(totalChars)}자`],
      ['넘침', oversetText, (oversetChars ?? 0) > 0],
    ];
  }
  const { baseDpi, scale } = content;
  return [
    ['유효 해상도', scale ? `${formatCount(scale.effectiveDpi)} dpi` : EMPTY_VALUE],
    ['원본 해상도', `${formatCount(baseDpi)} dpi`],
    ['가로 배율', scale ? `${formatCount(scale.scaleXPct)}%` : EMPTY_VALUE],
    ['세로 배율', scale ? `${formatCount(scale.scaleYPct)}%` : EMPTY_VALUE],
  ];
};

const CONTENT_KIND_LABEL: Record<InfoFrameContent['kind'], string> = { text: '텍스트', image: '화상' };

type ContentSectionProps = {
  content: InfoFrameContent | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

const ContentSection = ({ content, open, onOpenChange }: ContentSectionProps): React.ReactElement => {
  const titleId = React.useId();
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      render={<section aria-labelledby={titleId} />}
      className="p-2.5"
    >
      <CollapsibleTrigger className="flex w-full cursor-pointer items-center gap-2 rounded-sm py-1 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
        <span id={titleId} className="shrink-0 font-semibold">내용</span>
        {content ? (
          <span
            className="ml-auto truncate text-[11px] text-muted-foreground"
            title={CONTENT_KIND_LABEL[content.kind]}
          >
            {CONTENT_KIND_LABEL[content.kind]}
          </span>
        ) : null}
        <Chevron aria-hidden="true" className={cn('size-3.5 shrink-0', !content && 'ml-auto')} />
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        {/* 선택이 바뀌어도 아래 면 규격이 움직이지 않도록 항상 두 줄 높이(2.25rem)를 유지한다. */}
        {content ? (
          <dl className="grid grid-cols-2 grid-rows-2 gap-x-4 gap-y-1 text-xs leading-4">
            {resolveContentRows(content).map(([label, value, isProblem]) => (
              // items-center: baseline 정렬은 라벨(산스)과 값(모노)의 기준선 차이로
              // 행 높이가 1rem보다 커질 수 있다(D-13 — 두 줄 높이를 정확히 유지).
              <div key={label} className="flex h-4 min-w-0 items-center justify-between gap-2">
                <dt className="shrink-0 text-muted-foreground">{label}</dt>
                <dd
                  className={cn('truncate font-mono tabular-nums', isProblem ? 'text-destructive' : 'text-foreground')}
                  title={value === EMPTY_VALUE ? undefined : value}
                >
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="h-9 line-clamp-2 text-xs leading-4 text-muted-foreground" title={EMPTY_CONTENT_HINT}>
            {EMPTY_CONTENT_HINT}
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
};

type SpecSectionProps = {
  spec: InfoDocumentSpec | null;
  showBleed: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEditSpec: InfoPaneHostProps['onEditSpec'];
};

const SpecSection = ({ spec, showBleed, open, onOpenChange, onEditSpec }: SpecSectionProps): React.ReactElement => {
  const titleId = React.useId();
  const Chevron = open ? ChevronDown : ChevronRight;
  const geometry = spec?.initialGeometry;
  const specPageId = spec?.pageId ?? null;
  const presetName = geometry ? findPresetName(geometry.width, geometry.height) : CUSTOM_PRESET_VALUE;
  const edgeLabels = ['위', '아래', ...(spec?.edgeMode === 'facing' ? ['안쪽', '바깥쪽'] : ['왼쪽', '오른쪽'])];
  const edgeRows: ReadonlyArray<readonly [label: string, values: readonly number[]]> = geometry
    ? [
        ['여백', [geometry.paddingTop, geometry.paddingBottom, geometry.paddingLeft, geometry.paddingRight]],
        ...(showBleed
          ? [['도련', [geometry.bleedTop, geometry.bleedBottom, geometry.bleedLeft, geometry.bleedRight]] as const]
          : []),
      ]
    : [];
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      render={<section aria-labelledby={titleId} />}
      className="p-2.5"
    >
      <div className="flex items-center gap-1">
        <CollapsibleTrigger className="flex min-h-(--control-h) min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm py-1 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
          <span id={titleId} className="shrink-0 font-semibold">면 규격</span>
          {spec?.label ? (
            <span className="ml-auto truncate text-[11px] text-muted-foreground" title={spec.label}>
              {spec.label}
            </span>
          ) : null}
          <Chevron aria-hidden="true" className={cn('size-3.5 shrink-0', !spec?.label && 'ml-auto')} />
        </CollapsibleTrigger>
        {specPageId !== null && onEditSpec ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="shrink-0"
            aria-label="면 설정"
            title="면 설정"
            onClick={() => onEditSpec(specPageId)}
          >
            <Settings2 />
          </Button>
        ) : null}
      </div>
      <CollapsibleContent className="flex flex-col gap-2 pt-2">
        {geometry ? (
          <>
            <dl className="flex items-center justify-between gap-2 text-xs">
              <dt className="shrink-0 text-muted-foreground">크기</dt>
              <dd className="flex min-w-0 items-center gap-2">
                {presetName !== CUSTOM_PRESET_VALUE && (
                  <span className="truncate text-muted-foreground" title={presetName}>{presetName}</span>
                )}
                <span className="shrink-0 font-mono tabular-nums">
                  {`${formatNumber(geometry.width)} × ${formatNumber(geometry.height)}`}
                </span>
              </dd>
            </dl>
            <Table aria-label={showBleed ? '여백과 도련' : '여백'}>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col" className="px-1"><span className="sr-only">구분</span></TableHead>
                  {edgeLabels.map((label) => (
                    <TableHead key={label} scope="col" className="px-1 text-right">{label}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {edgeRows.map(([label, values]) => (
                  <TableRow key={label} className="hover:bg-transparent">
                    <TableHead scope="row" className="h-auto bg-transparent px-1 py-(--table-cell-py) font-normal">{label}</TableHead>
                    {values.map((value, index) => (
                      <TableCell key={edgeLabels[index]} className="px-1 text-right font-mono tabular-nums">
                        {formatNumber(value)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">표시할 면이 없습니다.</p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
};

/**
 * 읽기 전용 정보 패널.
 *
 * 위쪽 계기판(상태 줄 + 2×2 칸)은 항상 같은 자리와 높이를 유지하고, 그리는 중에는
 * 아래 두 칸의 내용만 바뀐다. 내용과 면 규격은 그 아래 스크롤 영역에서 접을 수 있다.
 */
export const InfoPane = ({
  pageData,
  sidebarOpen,
  activePageId,
  editingMasterId,
  scrollRef,
  previewScale,
  guideDrag,
  onEditSpec,
}: InfoPaneProps): React.ReactElement => {
  const manager = useEditManagerContext();
  const { bleed: showBleed } = useEditorFeatures();
  const { frameSize, content, pointer, insertPreview } = useInfoTracking({
    enabled: sidebarOpen,
    manager,
    scrollRef,
    previewScale,
    documentData: pageData,
  });
  const spec = React.useMemo(
    () => (pageData ? resolveInfoDocumentSpec(pageData, { activePageId, editingMasterId }) : null),
    [pageData, activePageId, editingMasterId],
  );
  const subject = resolveInfoSubject(insertPreview, guideDrag, frameSize);
  const { state: panelState, setState: setPanelState } = useEditorPanelState<InfoPanelPersistedState>('info');
  const pointerPageId = pointer?.pageId ?? null;
  // 포인터 이동마다 전체 면 목록을 다시 훑지 않도록 면이 바뀔 때만 라벨을 다시 계산한다.
  const pointerNote = React.useMemo(
    () => (pageData && pointerPageId !== null ? resolveInfoPageLabel(pageData, pointerPageId, editingMasterId) : null),
    [pageData, pointerPageId, editingMasterId],
  );

  const SubjectIcon = subject.icon;

  return (
    <div className="flex h-full flex-col overflow-hidden" data-testid="info-pane">
      <div className="shrink-0 border-b">
        <div className="flex h-8 items-center gap-1.5 bg-card px-2.5 text-xs" data-testid="info-subject">
          <SubjectIcon
            aria-hidden="true"
            className={cn('size-3.5 shrink-0', subject.live ? 'text-primary' : 'text-muted-foreground')}
          />
          <span className={cn('truncate font-medium', subject.live && 'text-primary')} title={subject.label}>
            {subject.label}
          </span>
          <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">단위 mm</span>
        </div>
        <div className="grid grid-cols-2 gap-px border-t bg-border">
          <ReadoutCell title="포인터 · 면" icon={Crosshair} rows={pointRows(pointer?.page)} note={pointerNote} />
          <ReadoutCell title="포인터 · 프레임" icon={SquareDashedMousePointer} rows={pointRows(pointer?.frame)} />
          <ReadoutCell {...subject.primary} live={subject.live} />
          <ReadoutCell {...subject.secondary} live={subject.live} />
        </div>
      </div>
      <div className="min-h-0 flex-1 divide-y overflow-y-auto">
        <ContentSection
          content={content}
          open={panelState?.contentOpen ?? true}
          onOpenChange={(contentOpen) => setPanelState((prev) => ({ ...prev, contentOpen }))}
        />
        <SpecSection
          spec={spec}
          showBleed={showBleed}
          open={panelState?.specOpen ?? true}
          onOpenChange={(specOpen) => setPanelState((prev) => ({ ...prev, specOpen }))}
          onEditSpec={onEditSpec}
        />
      </div>
    </div>
  );
};
