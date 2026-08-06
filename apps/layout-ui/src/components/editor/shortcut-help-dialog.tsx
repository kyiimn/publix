import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { HelpCircle, Search } from 'lucide-react';
import {
  SHORTCUT_CATEGORIES,
  type ShortcutCategory,
  type ShortcutEntry,
} from '@/components/editor/editor-shortcut-data';

/** 2열 레이아웃에서 좌측/우측 컬럼에 배치할 카테고리 인덱스 분할. */
const HALF = Math.ceil(SHORTCUT_CATEGORIES.length / 2);
const LEFT_CATEGORIES = SHORTCUT_CATEGORIES.slice(0, HALF);
const RIGHT_CATEGORIES = SHORTCUT_CATEGORIES.slice(HALF);

/**
 * 단축키 도움말 Dialog — 좌측 툴바 하단 ? 버튼으로 화면 중앙 Modal 표시.
 *
 * 검색 필터로 단축키를 실시간 필터링하고, 카테고리별로 2열 그리드로 배치한다.
 * 각 키는 `Kbd` keycap 컴포넌트로 렌더링된다.
 *
 * @returns 도움말 버튼 + Dialog JSX
 *
 * @example
 * ```tsx
 * <ShortcutHelpDialog />
 * ```
 */
export function ShortcutHelpDialog(): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');

  const filteredLeft = React.useMemo(
    () => filterCategories(LEFT_CATEGORIES, query),
    [query],
  );
  const filteredRight = React.useMemo(
    () => filterCategories(RIGHT_CATEGORIES, query),
    [query],
  );
  const hasResults = filteredLeft.length > 0 || filteredRight.length > 0;

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={() => setOpen(true)}
              aria-label="단축키 도움말"
            >
              <HelpCircle className="size-4" />
            </Button>
          )}
        />
        <TooltipContent side="right">단축키 도움말</TooltipContent>
      </Tooltip>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>단축키</DialogTitle>
            <DialogDescription>
              키보드 단축키 참조. 검색으로 필터링할 수 있습니다.
            </DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="단축키 검색..."
              className="pl-8"
              aria-label="단축키 검색"
            />
          </div>
          {hasResults ? (
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 overflow-y-auto max-h-[60vh] pr-1">
              <ShortcutColumn categories={filteredLeft} />
              <ShortcutColumn categories={filteredRight} />
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">
              "{query}"에 해당하는 단축키가 없습니다.
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * 단축키 카테고리 목록을 검색어로 필터링한다.
 *
 * @param categories - 필터링 대상 카테고리 목록
 * @param query - 검색어 (키 또는 동작 설명에서 부분 일치)
 * @returns 검색어가 빈 문자열이면 원본, 아니면 필터링된 카테고리 목록
 *
 * @example
 * filterCategories(categories, '복사') // '복사'가 포함된 항목만 반환
 */
function filterCategories(
  categories: readonly ShortcutCategory[],
  query: string,
): readonly ShortcutCategory[] {
  const trimmed = query.trim().toLowerCase();
  if (trimmed === '') return categories;
  return categories
    .map((category) => ({
      ...category,
      entries: category.entries.filter(
        (entry) =>
          entry.action.toLowerCase().includes(trimmed) ||
          entry.keys.some((k) => k.toLowerCase().includes(trimmed)),
      ),
    }))
    .filter((category) => category.entries.length > 0);
}

/** 단축키 카테고리 컬럼 렌더링 — 여러 카테고리를 세로로 나열한다. */
function ShortcutColumn({
  categories,
}: {
  categories: readonly ShortcutCategory[];
}): React.ReactElement {
  return (
    <div className="flex flex-col gap-4">
      {categories.map((category) => (
        <section key={category.title} className="flex flex-col gap-1.5">
          <h3 className="text-base font-semibold tracking-wide text-muted-foreground uppercase">
            {category.title}
          </h3>
          <div className="flex flex-col gap-1">
            {category.entries.map((entry, i) => (
              <ShortcutRow key={`${category.title}-${i}`} entry={entry} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** 단축키 항목 행 — keycap 그룹 + 동작 설명. */
function ShortcutRow({ entry }: { entry: ShortcutEntry }): React.ReactElement {
  return (
    <div className="flex items-start justify-between gap-4 rounded px-1.5 py-1 hover:bg-muted/50">
      <div className="flex shrink-0 flex-wrap items-center gap-1">
        {entry.keys.map((token, i) => (
          <KeyToken key={i} token={token} />
        ))}
      </div>
      <span className="min-w-0 flex-1 text-right text-sm leading-5 text-muted-foreground">
        {entry.action}
      </span>
    </div>
  );
}

/**
 * 단축키 토큰 렌더링 — keycap 또는 구분자.
 *
 * `'+'`와 `'/'`는 구분자로, 그 외는 keycap으로 렌더링한다.
 * `'+'`는 동시 조합(더 가까운 간격), `'/'`는 대체 키(회색 슬래시)를 나타낸다.
 *
 * @param props.token - 키 문자열 또는 구분자 (`'+'`, `'/'`)
 * @returns keycap 요소 또는 구분자 span
 *
 * @example
 * <KeyToken token="Ctrl" />  // <Kbd>Ctrl</Kbd>
 * <KeyToken token="+" />     // <span>+</span>
 * <KeyToken token="/" />     // <span>/</span>
 */
function KeyToken({ token }: { token: string }): React.ReactElement {
  if (token === '+') {
    return <span className="text-muted-foreground text-sm">+</span>;
  }
  if (token === '/') {
    return <span className="text-muted-foreground/60 px-0.5 text-sm">/</span>;
  }
  return <Kbd>{token}</Kbd>;
}