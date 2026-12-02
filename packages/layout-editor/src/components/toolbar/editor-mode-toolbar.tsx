import * as React from 'react';
import {
  cn,
  Button,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Separator,
  Kbd,
  KbdGroup,
} from '@publix/ui';
import { ShortcutHelpDialog } from '../dialog/shortcut-help-dialog';
import {
  MousePointer2,
  PencilRuler,
  PencilLine,
  VectorSquare,
  WholeWord,
  SquarePilcrow,
  ImagePlus,
  Image as ImageIcon,
  Table,
  Pin,
  Magnet,
  PenTool,
  SquareDashed,
  Settings2,
  Undo2,
  Redo2,
  Trash2,
  Ruler,
  Slash,
  Eye,
} from 'lucide-react';
import { useEditorFeatures } from '../features/features-context';

/**
 * 툴바 모드 — 모든 툴바 버튼은 라디오 그룹처럼 하나만 활성화된다.
 *
 * - `'select'` — 선택 모드 (insertMode=null, textEditMode=false, layoutEditMode=false, imageEditMode=false)
 * - `'layout-edit'` — 레이아웃 편집 모드 (layoutEditMode=true)
 * - `'text-edit'` — 텍스트 편집 모드 (textEditMode=true)
 * - `'image-edit'` — 이미지 편집 모드 (imageEditMode=true)
 * - `'draw-frame'` — 프레임 영역 그리기 (insertMode={type:'frame', position:'static'})
 * - `'draw-title'` — 제목 영역 그리기 (insertMode={type:'text', position:'static'})
 * - `'draw-body'` — 본문 영역 그리기 (insertMode={type:'text-frame', position:'static'})
 * - `'draw-image'` — 이미지 영역 그리기 (insertMode={type:'image', position:'static'})
 * - `'draw-table'` — 표 영역 그리기 (insertMode={type:'table', position:'static', tableRows, tableCols})
 * - `'draw-line'` — 직선 그리기 (insertMode={type:'line', position:'absolute'})
 */
export type ToolbarMode =
  | 'select'
  | 'layout-edit'
  | 'text-edit'
  | 'image-edit'
  | 'draw-frame'
  | 'draw-title'
  | 'draw-body'
  | 'draw-image'
  | 'draw-table'
  | 'draw-line';

/** 툴바 버튼 정의 — 순서대로 렌더링된다. */
const TOOLBAR_ITEMS: ReadonlyArray<{
  readonly mode: ToolbarMode;
  readonly label: string;
  /** 도구 단축키 (Shift 조합 포함). 입력 필드/텍스트 편집 중에는 무시된다. */
  readonly shortcutKey: string;
  readonly Icon: React.ComponentType<{ className?: string }>;
  readonly separatorAfter?: boolean;
}> = [
  { mode: 'select', label: '선택 모드', shortcutKey: 'V', Icon: MousePointer2 },
  { mode: 'layout-edit', label: '레이아웃 편집 모드', shortcutKey: 'M', Icon: PencilRuler },
  { mode: 'text-edit', label: '텍스트 편집 모드', shortcutKey: 'T', Icon: PencilLine },
  { mode: 'image-edit', label: '이미지 편집 모드', shortcutKey: 'I', Icon: ImageIcon },
  { mode: 'draw-frame', label: '프레임 영역 그리기', shortcutKey: 'B', Icon: VectorSquare, separatorAfter: true },
  { mode: 'draw-title', label: '제목 영역 그리기', shortcutKey: 'Shift+B', Icon: WholeWord },
  { mode: 'draw-body', label: '본문 영역 그리기', shortcutKey: 'P', Icon: SquarePilcrow },
  { mode: 'draw-image', label: '이미지 영역 그리기', shortcutKey: 'Shift+I', Icon: ImagePlus },
  { mode: 'draw-table', label: '표 영역 그리기', shortcutKey: 'Shift+T', Icon: Table },
  { mode: 'draw-line', label: '선 그리기 (Shift: 수평/수직/45°)', shortcutKey: 'L', Icon: Slash },
] as const;

import { type LayoutEditorRole } from '../frame/frame-role';

type EditorModeToolbarProps = {
  /** 현재 활성 툴바 모드. */
  mode: ToolbarMode;
  /** 툴바 모드 변경 콜백. */
  onModeChange: (mode: ToolbarMode) => void;
  /** 절대 모드(드로잉 기본 position) 활성 여부. */
  absoluteInsertDefault: boolean;
  /** 절대 모드 토글 콜백. */
  onAbsoluteInsertDefaultChange: (enabled: boolean) => void;
  /** 그리드 스냅 활성 여부. */
  snapEnabled: boolean;
  /** 그리드 스냅 토글 콜백. */
  onSnapEnabledChange: (enabled: boolean) => void;
  /** 연속 그리기 모드 활성 여부. */
  persistentDrawMode: boolean;
  /** 연속 그리기 모드 토글 콜백. */
  onPersistentDrawModeChange: (enabled: boolean) => void;
  /** 보더 없는 요소의 placeholder border 표시 여부. */
  showPlaceholderBorders: boolean;
  /** placeholder border 표시 토글 콜백. */
  onShowPlaceholderBordersChange: (enabled: boolean) => void;
  /** 눈금자 표시 여부. */
  showRulers?: boolean;
  /** 눈금자 표시 토글 콜백. */
  onShowRulersChange?: (enabled: boolean) => void;
  /** 통합 미리보기 모드 활성 여부. */
  isPreviewMode?: boolean;
  /** 통합 미리보기 모드 토글 콜백. */
  onTogglePreviewMode?: () => void;
  /** LayoutEditor의 역할. `'header'` 역할이면 면 설정 버튼 숨김. */
  editorRole: LayoutEditorRole | undefined;
  /** 면 설정 다이얼로그 열기 콜백. */
  onPageSettingOpen: () => void;
  /** 실행 취소 가능 여부. 미지정 시 편집 버튼 그룹을 표시하지 않는다. */
  canUndo?: boolean;
  /** 다시 실행 가능 여부. */
  canRedo?: boolean;
  /** 실행 취소 콜백. 미지정 시 편집 버튼 그룹을 표시하지 않는다. */
  onUndo?: () => void;
  /** 다시 실행 콜백. */
  onRedo?: () => void;
  /** 선택된 레이아웃 수. 0이면 삭제 버튼 비활성화. */
  selectedLayoutCount?: number;
  /** 삭제 클릭 콜백. */
  onDeleteClick?: () => void;
};

/**
 * 단축키 문자열을 Kbd keycap 배열로 분해한다.
 *
 * `"Shift+B"` → `['Shift', 'B']`, `"V"` → `['V']`.
 *
 * @param shortcut - 단축키 문자열 (`+` 로 구분)
 * @returns 개별 키 문자열 배열
 *
 * @example
 * parseShortcutKeys('Shift+B') // ['Shift', 'B']
 * parseShortcutKeys('V')       // ['V']
 */
function parseShortcutKeys(shortcut: string): string[] {
  return shortcut.split('+');
}

/** 단축키 키 배열을 Kbd keycap 그룹으로 렌더링한다. */
function ShortcutKeys({ keys }: { keys: string[] }): React.ReactElement {
  return (
    <KbdGroup>
      {keys.map((key) => (
        <Kbd key={key}>{key}</Kbd>
      ))}
    </KbdGroup>
  );
}

/**
 * 레이아웃 편집기 좌측 모드 선택 툴바.
 *
 * 선택, 레이아웃 편집, 텍스트 편집, 프레임/제목/본문/이미지 영역 그리기
 * 모드 전환 버튼을 수직으로 배치한다.
 *
 * @param props - {@link EditorModeToolbarProps}
 * @returns 좌측 모드 툴바 JSX
 *
 * @example
 * ```tsx
 * <EditorModeToolbar mode={toolbarMode} onModeChange={setToolbarMode} />
 * ```
 */
export function EditorModeToolbar({
  mode,
  onModeChange,
  absoluteInsertDefault,
  onAbsoluteInsertDefaultChange,
  snapEnabled,
  onSnapEnabledChange,
  persistentDrawMode,
  onPersistentDrawModeChange,
  showPlaceholderBorders,
  onShowPlaceholderBordersChange,
  showRulers = true,
  onShowRulersChange,
  isPreviewMode = false,
  onTogglePreviewMode,
  editorRole,
  onPageSettingOpen,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  selectedLayoutCount,
  onDeleteClick,
}: EditorModeToolbarProps): React.ReactElement {
  const showEditActions = onUndo !== undefined && onRedo !== undefined && onDeleteClick !== undefined;
  const { rulersAndGuides: rulersEnabled, lineTool: lineToolEnabled } = useEditorFeatures();

  return (
    <div className="flex w-11 shrink-0 flex-col items-center gap-1 border-r bg-card py-2">
      {showEditActions && (
        <>
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={onUndo}
                  disabled={!canUndo}
                  className="size-8"
                  aria-label="실행 취소"
                >
                  <Undo2 className="size-4" />
                </Button>
              )}
            />
            <TooltipContent side="right">실행 취소</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={onRedo}
                  disabled={!canRedo}
                  className="size-8"
                  aria-label="다시 실행"
                >
                  <Redo2 className="size-4" />
                </Button>
              )}
            />
            <TooltipContent side="right">다시 실행</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={onDeleteClick}
                  disabled={selectedLayoutCount === 0}
                  className={cn('size-8 text-destructive hover:text-destructive', selectedLayoutCount === 0 && 'opacity-50')}
                  aria-label="요소 삭제"
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            />
            <TooltipContent side="right">요소 삭제</TooltipContent>
          </Tooltip>
          <Separator className="my-1 w-6" />
        </>
      )}
      {TOOLBAR_ITEMS.filter((item) => item.mode !== 'draw-line' || lineToolEnabled).map((item, index) => (
        <React.Fragment key={item.mode}>
          {item.separatorAfter && index > 0 ? <Separator className="my-1 w-6" /> : null}
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => onModeChange(item.mode)}
                  className={cn('size-8', mode === item.mode && 'bg-primary/15 text-primary')}
                  aria-label={item.label}
                  aria-pressed={mode === item.mode}
                >
                  <item.Icon className="size-4" />
                </Button>
              )}
            />
            <TooltipContent side="right">
              <div className="flex items-center gap-1.5">
                <span>{item.label}</span>
                <ShortcutKeys keys={parseShortcutKeys(item.shortcutKey)} />
              </div>
            </TooltipContent>
          </Tooltip>
        </React.Fragment>
      ))}
      <Separator className="my-1 w-6" />
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => onAbsoluteInsertDefaultChange(!absoluteInsertDefault)}
              className={cn('size-8', absoluteInsertDefault && 'bg-primary/15 text-primary')}
              aria-label="절대 모드"
              aria-pressed={absoluteInsertDefault}
            >
              <Pin className={'size-4'} />
            </Button>
          )}
        />
        <TooltipContent side="right">
          {absoluteInsertDefault
            ? '절대 모드 켜짐 (그리면 절대 / Ctrl+그리면 정적) — 클릭하여 끄기'
            : '절대 모드 꺼짐 (그리면 정적 / Ctrl+그리면 절대) — 클릭하여 켜기'}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => onSnapEnabledChange(!snapEnabled)}
              className={cn('size-8', snapEnabled && 'bg-primary/15 text-primary')}
              aria-label={snapEnabled ? '스냅 끄기' : '스냅 켜기'}
              aria-pressed={snapEnabled}
            >
              <Magnet className={'size-4'} />
            </Button>
          )}
        />
        <TooltipContent side="right">
          {snapEnabled ? '스냅 켜짐 (그리드 흡착) — 클릭하여 끄기' : '스냅 꺼짐 (자유 이동) — 클릭하여 켜기'}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => onPersistentDrawModeChange(!persistentDrawMode)}
              className={cn('size-8', persistentDrawMode && 'bg-primary/15 text-primary')}
              aria-label="연속 그리기"
              aria-pressed={persistentDrawMode}
            >
              <PenTool className="size-4" />
            </Button>
          )}
        />
        <TooltipContent side="right">연속 그리기 (켜짐: 도구 유지 / 꺼짐: 그린 후 자동 전환)</TooltipContent>
      </Tooltip>
      {rulersEnabled && onShowRulersChange && (
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onShowRulersChange(!showRulers)}
                className={cn('size-8', showRulers && 'bg-primary/15 text-primary')}
                aria-label="눈금자 표시"
                aria-pressed={showRulers}
              >
                <Ruler className="size-4" />
              </Button>
            )}
          />
          <TooltipContent side="right">
            <div className="flex items-center gap-1.5">
              <span>{showRulers ? '눈금자 숨기기' : '눈금자 표시'}</span>
              <ShortcutKeys keys={['Ctrl', 'Alt', 'R']} />
            </div>
          </TooltipContent>
        </Tooltip>
      )}
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => onShowPlaceholderBordersChange(!showPlaceholderBorders)}
              className={cn('size-8', showPlaceholderBorders && 'bg-primary/15 text-primary')}
              aria-label="안내선 표시"
              aria-pressed={showPlaceholderBorders}
            >
              <SquareDashed className="size-4" />
            </Button>
          )}
        />
        <TooltipContent side="right">안내선 표시 (켜짐: 여백·도련·사용자 가이드선·빈 테두리 표시 / 꺼짐: 숨김)</TooltipContent>
      </Tooltip>
      {onTogglePreviewMode && (
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onTogglePreviewMode}
                className={cn('size-8', isPreviewMode && 'bg-primary/15 text-primary')}
                aria-label="미리보기 모드"
                aria-pressed={isPreviewMode}
              >
                <Eye className="size-4" />
              </Button>
            )}
          />
          <TooltipContent side="right">
            <div className="flex items-center gap-1.5">
              <span>{isPreviewMode ? '편집 보기 복원' : '미리보기 모드'}</span>
              <ShortcutKeys keys={['W']} />
            </div>
          </TooltipContent>
        </Tooltip>
      )}
      <div className="flex-1" />
      {editorRole !== 'header' && (
        <>
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="ghost"
                  onClick={onPageSettingOpen}
                  className="flex h-auto w-8 flex-col items-center gap-1.5 py-1.5"
                  aria-label="페이지 설정"
                >
                  <Settings2 className="size-4" />
                  <span className="text-xs text-muted-foreground" style={{ writingMode: 'vertical-rl' }}>페이지 설정</span>
                </Button>
              )}
            />
            <TooltipContent side="right">페이지 설정</TooltipContent>
          </Tooltip>
          <Separator />
        </>
      )}
      <ShortcutHelpDialog />
    </div>
  );
}