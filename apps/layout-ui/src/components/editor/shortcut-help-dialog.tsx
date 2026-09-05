import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { HelpCircle, Search } from 'lucide-react';
import {
  SHORTCUT_CATEGORIES,
  type ShortcutCategory,
  type ShortcutEntry,
} from '@/components/editor/editor-shortcut-data';

/** 좌측 컬럼에 배치할 카테고리 (나머지는 우측). 레이아웃 편집을 우측으로 이동. */
const LEFT_TITLES = ['전역', '도구 전환', '텍스트 편집'] as const;
const LEFT_CATEGORIES = SHORTCUT_CATEGORIES.filter((c) =>
  (LEFT_TITLES as readonly string[]).includes(c.title),
);
const RIGHT_CATEGORIES = SHORTCUT_CATEGORIES.filter(
  (c) => !(LEFT_TITLES as readonly string[]).includes(c.title),
);

/** 카테고리 제목을 스크롤 앵커 id로 변환한다. 한글/공백을 그대로 사용 가능하다.
 *
 * @param title - 카테고리 제목
 * @returns 스크롤 앵커로 사용할 DOM id
 */
function sectionId(title: string): string {
  return `shortcut-section-${title}`;
}

/**
 * 단축키 도움말 Dialog — 좌측 툴바 하단 ? 버튼으로 화면 중앙 Modal 표시.
 *
 * 검색 필터로 단축키를 실시간 필터링하고, 카테고리별로 2열 그리드로 배치한다.
 * 검색 바 아래 섹션 버튼을 클릭하면 해당 카테고리로 스크롤한다.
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

  /**
   * 섹션 버튼 클릭 — 해당 카테고리 제목으로 스크롤한다.
   *
   * @param title - 이동할 카테고리 제목
   * @returns void (side-effect only)
   */
  const handleSectionJump = (title: string): void => {
    document
      .getElementById(sectionId(title))
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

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
          <div className="flex flex-wrap gap-1.5" aria-label="섹션 바로가기">
            {SHORTCUT_CATEGORIES.map((category) => (
              <Button
                key={category.title}
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => handleSectionJump(category.title)}
              >
                {category.title}
              </Button>
            ))}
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

/** 단축키 카테고리 컬럼 렌더링 — 여러 카테고리를 세로로 나열한다.
 *
 * @param props.categories - 렌더링할 카테고리 목록
 * @returns 카테고리 섹션들이 세로로 나열된 컬럼 요소
 */
function ShortcutColumn({
  categories,
}: {
  categories: readonly ShortcutCategory[];
}): React.ReactElement {
  return (
    <div className="flex flex-col gap-4">
      {categories.map((category) => (
        <section
          key={category.title}
          id={sectionId(category.title)}
          className="flex flex-col gap-1.5 scroll-mt-2"
        >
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
    <div className="flex items-start justify-between gap-3 rounded px-1.5 py-1 hover:bg-muted/50">
      <KbdGroup className="shrink-0 flex-wrap">
        {entry.keys.map((token, i) => (
          <KeyToken key={i} token={token} />
        ))}
      </KbdGroup>
      <span className="min-w-0 flex-1 text-right text-xs leading-5 text-muted-foreground max-w-1/2 wrap-break-word">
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
    return <></>;
  }
  return <Kbd>{token}</Kbd>;
}