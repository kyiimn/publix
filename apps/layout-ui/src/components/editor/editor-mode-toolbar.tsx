import * as React from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Separator } from '@/components/ui/separator';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { ShortcutHelpDialog } from '@/components/editor/shortcut-help-dialog';
import {
  MousePointer2,
  PencilRuler,
  PencilLine,
  VectorSquare,
  WholeWord,
  SquarePilcrow,
  ImagePlus,
  Table,
} from 'lucide-react';

/**
 * 툴바 모드 — 모든 툴바 버튼은 라디오 그룹처럼 하나만 활성화된다.
 *
 * - `'select'` — 선택 모드 (insertMode=null, textEditMode=false, layoutEditMode=false)
 * - `'layout-edit'` — 레이아웃 편집 모드 (layoutEditMode=true)
 * - `'text-edit'` — 텍스트 편집 모드 (textEditMode=true)
 * - `'draw-box'` — 박스 영역 그리기 (insertMode={type:'box', position:'static'})
 * - `'draw-title'` — 제목 영역 그리기 (insertMode={type:'text', position:'static'})
 * - `'draw-body'` — 본문 영역 그리기 (insertMode={type:'paragraph', position:'static'})
 * - `'draw-image'` — 이미지 영역 그리기 (insertMode={type:'image', position:'static'})
 * - `'draw-table'` — 표 영역 그리기 (insertMode={type:'table', position:'static', tableRows, tableCols})
 */
export type ToolbarMode =
  | 'select'
  | 'layout-edit'
  | 'text-edit'
  | 'draw-box'
  | 'draw-title'
  | 'draw-body'
  | 'draw-image'
  | 'draw-table';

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
  { mode: 'draw-box', label: '박스 영역 그리기', shortcutKey: 'B', Icon: VectorSquare, separatorAfter: true },
  { mode: 'draw-title', label: '제목 영역 그리기', shortcutKey: 'Shift+B', Icon: WholeWord },
  { mode: 'draw-body', label: '본문 영역 그리기', shortcutKey: 'P', Icon: SquarePilcrow },
  { mode: 'draw-image', label: '이미지 영역 그리기', shortcutKey: 'I', Icon: ImagePlus },
  { mode: 'draw-table', label: '표 영역 그리기', shortcutKey: 'Shift+T', Icon: Table },
] as const;

type EditorModeToolbarProps = {
  /** 현재 활성 툴바 모드. */
  mode: ToolbarMode;
  /** 툴바 모드 변경 콜백. */
  onModeChange: (mode: ToolbarMode) => void;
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
 * 선택, 레이아웃 편집, 텍스트 편집, 박스/제목/본문/이미지 영역 그리기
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
}: EditorModeToolbarProps): React.ReactElement {
  return (
    <div className="flex w-11 shrink-0 flex-col items-center gap-1 border-r bg-card py-2">
      {TOOLBAR_ITEMS.map((item, index) => (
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
      <div className="flex-1" />
      <ShortcutHelpDialog />
    </div>
  );
}