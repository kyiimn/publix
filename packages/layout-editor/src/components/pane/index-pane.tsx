import * as React from 'react';
import {
  Button,
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';
import {
  buildProperNameIndexKey,
  compareIndexTopics,
  resolveIndexMarkerPageTexts,
  resolveIndexMarkerStatuses,
  resolveIndexSectionHeading,
  serializeIndexTopics,
  type DocumentData,
  type IndexCapitalizeScope,
  type IndexCrossRefType,
  type IndexMarkerData,
  type IndexMarkerStatus,
  type IndexTopicData,
} from 'layout-element/react';
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { useEditManagerContext } from '../../contexts';
import { useEditorPanelState } from '../panel/panels-state-context';
import {
  IndexGenerateDialog,
  IndexMarkerDialog,
  IndexReferenceDialog,
  IndexSortOptionsDialog,
  IndexTopicDialog,
} from '../dialog';

export type IndexPaneProps = {
  pageData?: DocumentData;
};

type IndexPanelState = {
  mode: 'reference' | 'topic';
  showUnused: boolean;
  findQuery: string;
  expandedTopicIds: string[];
};

const DEFAULT_STATE: IndexPanelState = {
  mode: 'reference',
  showUnused: false,
  findQuery: '',
  expandedTopicIds: [],
};

const CAPITALIZE_SCOPE_OPTIONS: readonly { value: IndexCapitalizeScope; label: string }[] = [
  { value: 'selectedTopic', label: '선택한 토픽만' },
  { value: 'selectedTopicAndSubtopics', label: '선택한 토픽+하위' },
  { value: 'allLevel1', label: '모든 1단계 토픽' },
  { value: 'all', label: '모든 토픽' },
];

const CROSS_REF_LABELS: Record<IndexCrossRefType, string> = {
  see: '참고',
  seeAlso: '함께 보기',
  seeHerein: '이 항목 참고',
  seeAlsoHerein: '이 항목 함께 보기',
  seeAlsoAuto: 'See [also]',
  custom: '사용자 정의',
};

const STATUS_BADGE_MAP: Record<Exclude<IndexMarkerStatus, 'ok'>, string> = {
  hidden: 'HL',
  overset: 'PN',
  pasteboard: 'PB',
  master: 'MASTER',
  missing: 'MISSING',
};

const isValidImportedTopic = (item: unknown): item is IndexTopicData => {
  if (typeof item !== 'object' || item === null) return false;
  const obj = item as Record<string, unknown>;
  if (typeof obj.id !== 'string' || obj.id.length === 0) return false;
  if (!Array.isArray(obj.levels) || obj.levels.length === 0) return false;
  return typeof obj.levels[0] === 'string' && obj.levels[0].trim().length > 0;
};

export const IndexPane: React.FC<IndexPaneProps> = ({ pageData }) => {
  const editManager = useEditManagerContext();
  const panelState = useEditorPanelState<IndexPanelState>('index');
  const [localState, setLocalState] = React.useState<IndexPanelState>(DEFAULT_STATE);
  const resolvedState = panelState.state ?? localState;
  const mode = resolvedState.mode;
  const showUnused = resolvedState.showUnused;
  const findQuery = resolvedState.findQuery;
  const expandedTopicIds = React.useMemo(
    () => resolvedState.expandedTopicIds ?? [],
    [resolvedState.expandedTopicIds],
  );
  const expandedSet = React.useMemo(() => new Set(expandedTopicIds), [expandedTopicIds]);

  const [refOpen, setRefOpen] = React.useState(false);
  const [genOpen, setGenOpen] = React.useState(false);
  const [sortOpen, setSortOpen] = React.useState(false);
  const [editingTopic, setEditingTopic] = React.useState<IndexTopicData | undefined>(undefined);
  const [editingMarker, setEditingMarker] = React.useState<IndexMarkerData | undefined>(undefined);
  const [selectedTopicId, setSelectedTopicId] = React.useState<string | undefined>(undefined);
  const [capitalizeScope, setCapitalizeScope] = React.useState<IndexCapitalizeScope>('all');
  const [activeMatchIndex, setActiveMatchIndex] = React.useState(0);
  const [importNotice, setImportNotice] = React.useState<string | null>(null);
  const [previewStatuses, setPreviewStatuses] = React.useState<{
    docRef?: DocumentData;
    map: Map<string, IndexMarkerStatus>;
  }>({ map: new Map() });
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const sortMode = pageData?.indexSortMode ?? 'consonant';
  const hasFocusedTextFrame = Boolean(editManager?.focusedTextFrame) && !editManager?.focusedNote;

  React.useEffect(() => {
    const createImmediateEntry = (reverseProperName: boolean): void => {
      if (!editManager || !hasFocusedTextFrame) return;
      const selected = editManager.focusedSelectionText;
      if (selected.length === 0) return;

      const proper = reverseProperName ? buildProperNameIndexKey(selected) : null;
      const level1 = proper ? proper.display : selected;
      const sort1 = proper?.sortBy;
      const existing = (pageData?.indexTopics ?? []).find(
        (t) =>
          t.levels[0] === level1 &&
          t.levels[1] === undefined &&
          t.levels[2] === undefined &&
          t.levels[3] === undefined,
      );
      const topic: IndexTopicData = existing ?? {
        id: `it-${crypto.randomUUID()}`,
        levels: [level1],
        ...(sort1 !== undefined && { sortBy: [sort1] }),
      };
      editManager.upsertIndexTopicAndInsertMarker(topic, { pageRangeType: 'currentPage' });
    };

    const handleKeyDown = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      if (!e.shiftKey && !e.altKey && (e.key === '7' || e.code === 'Digit7')) {
        if (!hasFocusedTextFrame) return;
        e.preventDefault();
        setRefOpen(true);
        return;
      }
      if (e.shiftKey && e.altKey && e.code === 'BracketLeft') {
        if (!hasFocusedTextFrame) return;
        e.preventDefault();
        createImmediateEntry(false);
        return;
      }
      if (e.shiftKey && e.altKey && e.code === 'BracketRight') {
        if (!hasFocusedTextFrame) return;
        e.preventDefault();
        createImmediateEntry(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editManager, hasFocusedTextFrame, pageData?.indexTopics]);

  const setPanel = React.useCallback(
    (patch: Partial<IndexPanelState>) => {
      setLocalState((prev) => {
        const next = { ...DEFAULT_STATE, ...(panelState.state ?? prev), ...patch };
        panelState.setState(next);
        return next;
      });
    },
    [panelState],
  );

  const allTopics = React.useMemo(
    () => [...(pageData?.indexTopics ?? [])].sort((a, b) => compareIndexTopics(a, b, sortMode)),
    [pageData?.indexTopics, sortMode],
  );

  const topicById = React.useMemo(() => {
    const map = new Map<string, IndexTopicData>();
    for (const t of pageData?.indexTopics ?? []) map.set(t.id, t);
    return map;
  }, [pageData?.indexTopics]);

  const markers = pageData?.indexMarkers ?? [];
  const markerListByTopic = React.useMemo(() => {
    const map = new Map<string, IndexMarkerData[]>();
    for (const m of markers) {
      const list = map.get(m.topicId);
      if (list) list.push(m);
      else map.set(m.topicId, [m]);
    }
    return map;
  }, [markers]);

  const pageTextByMarker = React.useMemo(() => {
    if (!pageData) return new Map<string, string>();
    if (editManager?.resolveIndexMarkerPageTexts) {
      return editManager.resolveIndexMarkerPageTexts(pageData);
    }
    return resolveIndexMarkerPageTexts(pageData);
  }, [pageData, editManager]);

  const handleUpdatePreview = React.useCallback(() => {
    const nextMap = pageData
      ? editManager?.resolveIndexMarkerStatuses
        ? editManager.resolveIndexMarkerStatuses(pageData)
        : resolveIndexMarkerStatuses(pageData)
      : new Map<string, IndexMarkerStatus>();
    setPreviewStatuses({ ...(pageData !== undefined && { docRef: pageData }), map: nextMap });
  }, [pageData, editManager]);

  const isPreviewStale =
    markers.length > 0 &&
    previewStatuses.docRef !== undefined &&
    previewStatuses.docRef !== pageData;

  const query = findQuery.trim().toLowerCase();
  const visibleTopics = React.useMemo(() => {
    let list = allTopics;
    if (!showUnused && mode === 'reference') {
      list = list.filter(
        (t) => (markerListByTopic.get(t.id)?.length ?? 0) > 0 || (t.crossRefs?.length ?? 0) > 0,
      );
    }
    if (query.length > 0) {
      list = list.filter((t) => t.levels.filter(Boolean).join(' › ').toLowerCase().includes(query));
    }
    return list;
  }, [allTopics, showUnused, mode, markerListByTopic, query]);

  const toggleExpand = (
    topicId: string,
    opts?: { expandAllSub?: boolean; expandAll?: boolean },
  ): void => {
    if (opts?.expandAll) {
      const expandableTopics = visibleTopics.filter(
        (t) => (markerListByTopic.get(t.id)?.length ?? 0) > 0 || (t.crossRefs?.length ?? 0) > 0,
      );
      const allExpanded =
        expandableTopics.length > 0 && expandableTopics.every((t) => expandedSet.has(t.id));
      setPanel({ expandedTopicIds: allExpanded ? [] : expandableTopics.map((t) => t.id) });
      return;
    }

    const targetIds = [topicId];
    if (opts?.expandAllSub) {
      const topic = topicById.get(topicId);
      const parentLevels = topic?.levels.filter((lv): lv is string => typeof lv === 'string' && lv.length > 0) ?? [];
      if (parentLevels.length > 0) {
        for (const t of visibleTopics) {
          if (t.id === topicId) continue;
          const childLevels = t.levels.filter((lv): lv is string => typeof lv === 'string' && lv.length > 0);
          if (
            childLevels.length > parentLevels.length &&
            parentLevels.every((lv, i) => childLevels[i] === lv)
          ) {
            targetIds.push(t.id);
          }
        }
      }
    }

    const expanding = !expandedSet.has(topicId);
    const next = expanding
      ? [...new Set([...expandedTopicIds, ...targetIds])]
      : expandedTopicIds.filter((id) => !targetIds.includes(id));
    setPanel({ expandedTopicIds: next });
  };

  React.useEffect(() => {
    setActiveMatchIndex(0);
  }, [query, visibleTopics.length]);

  const stepMatch = (delta: 1 | -1): void => {
    if (visibleTopics.length === 0) return;
    setActiveMatchIndex((prev) => (prev + delta + visibleTopics.length) % visibleTopics.length);
  };

  const activeMatchTopicId =
    query.length > 0 && visibleTopics.length > 0
      ? visibleTopics[activeMatchIndex % visibleTopics.length]?.id
      : undefined;

  const topicsBySection = React.useMemo(() => {
    const map = new Map<string, IndexTopicData[]>();
    for (const t of visibleTopics) {
      const rawSort = t.sortBy?.[0]?.trim() ?? '';
      const sec = resolveIndexSectionHeading(rawSort.length > 0 ? rawSort : t.levels[0], sortMode);
      const arr = map.get(sec);
      if (arr) arr.push(t);
      else map.set(sec, [t]);
    }
    return map;
  }, [visibleTopics, sortMode]);

  const topicLabel = (t: IndexTopicData): string => t.levels.filter(Boolean).join(' › ');

  const handleImport = (file: File): void => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as unknown;
        if (!Array.isArray(parsed)) {
          setImportNotice('가져오기 실패: JSON 배열 형식이 아닙니다.');
          return;
        }
        const valid = parsed.filter(isValidImportedTopic);
        if (valid.length === 0) {
          setImportNotice('가져오기 실패: 유효한 색인 토픽이 없습니다.');
          return;
        }
        editManager?.importIndexTopics(valid);
        setImportNotice(null);
      } catch {
        setImportNotice('가져오기 실패: 올바른 JSON 파일이 아닙니다.');
      }
    };
    reader.readAsText(file);
  };

  const handleExport = (): void => {
    const data = JSON.stringify(serializeIndexTopics(pageData?.indexTopics), null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'index-topics.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const needsTopicSelection =
    capitalizeScope === 'selectedTopic' || capitalizeScope === 'selectedTopicAndSubtopics';
  const canApplyCapitalize = !needsTopicSelection || selectedTopicId !== undefined;

  return (
    <div className="flex h-full flex-col gap-2 p-2 text-xs">
      <div className="flex items-center justify-between gap-1 border-b pb-2">
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant={mode === 'reference' ? 'default' : 'outline'}
            className="h-7 px-2 text-xs"
            onClick={() => setPanel({ mode: 'reference' })}
          >
            참조
          </Button>
          <Button
            size="sm"
            variant={mode === 'topic' ? 'default' : 'outline'}
            className="h-7 px-2 text-xs"
            onClick={() => setPanel({ mode: 'topic' })}
          >
            토픽
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={() => setSortOpen(true)}
            title="정렬 옵션"
          >
            정렬
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={() => setGenOpen(true)}
          >
            <BookOpen className="mr-1 size-3.5" />
            색인 생성…
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-1">
        <div className="relative flex-1">
          <Search className="absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-7 pl-7 text-xs"
            placeholder="항목 찾기"
            value={findQuery}
            onChange={(e) => setPanel({ findQuery: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'Enter') {
                e.preventDefault();
                stepMatch(1);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                stepMatch(-1);
              }
            }}
          />
        </div>
        {query.length > 0 && visibleTopics.length > 0 && (
          <div className="flex items-center gap-0.5">
            <span className="px-1 text-[10px] text-muted-foreground">
              {activeMatchIndex + 1}/{visibleTopics.length}
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="size-6 p-0"
              onClick={() => stepMatch(-1)}
              title="이전 일치"
            >
              <ChevronUp className="size-3.5" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="size-6 p-0"
              onClick={() => stepMatch(1)}
              title="다음 일치"
            >
              <ChevronDown className="size-3.5" />
            </Button>
          </div>
        )}
      </div>

      <div className="flex items-center gap-1">
        <Button
          size="sm"
          variant="outline"
          className="h-7 flex-1 px-2 text-xs"
          disabled={!hasFocusedTextFrame}
          onClick={() => setRefOpen(true)}
        >
          <Plus className="mr-1 size-3.5" />
          새 색인 항목…
        </Button>
        {mode === 'reference' ? (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={handleUpdatePreview}
            title="마커 상태 미리보기 갱신 (HL/PN/PB)"
          >
            <RefreshCw className="mr-1 size-3" />
            미리보기 갱신{isPreviewStale ? ' *' : ''}
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={() => editManager?.removeUnusedIndexTopics()}
            title="미사용 토픽 제거"
          >
            미사용 제거
          </Button>
        )}
      </div>

      {mode === 'topic' && (
        <div className="flex items-center gap-1">
          <Select
            value={capitalizeScope}
            items={CAPITALIZE_SCOPE_OPTIONS}
            onValueChange={(v) => setCapitalizeScope(v as IndexCapitalizeScope)}
          >
            <SelectTrigger className="h-7 flex-1 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CAPITALIZE_SCOPE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            disabled={!canApplyCapitalize}
            onClick={() => editManager?.capitalizeIndexTopics(capitalizeScope, selectedTopicId)}
            title="첫 영문자 대문자화 적용"
          >
            대문자화
          </Button>
        </div>
      )}

      <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
        {mode === 'reference' && (
          <div className="flex items-center gap-1.5">
            <Checkbox
              id="idx-show-unused"
              checked={showUnused}
              onCheckedChange={(v) => setPanel({ showUnused: v === true })}
            />
            <Label htmlFor="idx-show-unused" className="cursor-pointer text-[11px] font-normal">
              미사용 토픽 표시
            </Label>
          </div>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11px]" onClick={handleExport}>
            내보내기
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-1.5 text-[11px]"
            onClick={() => fileInputRef.current?.click()}
          >
            가져오기
          </Button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImport(f);
            e.target.value = '';
          }}
        />
      </div>

      {importNotice !== null && (
        <div className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
          {importNotice}
        </div>
      )}

      <div className="flex-1 space-y-1.5 overflow-auto">
        {visibleTopics.length === 0 ? (
          <div className="py-6 text-center text-muted-foreground">
            등록된 색인 항목이 없습니다.
          </div>
        ) : (
          [...topicsBySection.entries()].map(([section, topics]) => (
            <div key={section} className="space-y-1">
              {mode === 'reference' && (
                <div className="px-1 pt-1 font-semibold text-muted-foreground">{section}</div>
              )}
              {topics.map((topic) => {
                const topicMarkers = markerListByTopic.get(topic.id) ?? [];
                const topicCrossRefs = topic.crossRefs ?? [];
                const hasDetails = topicMarkers.length > 0 || topicCrossRefs.length > 0;
                const isExpanded = expandedSet.has(topic.id);
                const isSelected = selectedTopicId === topic.id;
                const isActiveMatch = activeMatchTopicId === topic.id;
                const firstMarker = topicMarkers[0];

                return (
                  <div
                    key={topic.id}
                    className={`space-y-1 rounded border px-2 py-1.5 hover:bg-muted/40 ${
                      isActiveMatch ? 'ring-1 ring-primary' : ''
                    } ${mode === 'topic' && isSelected ? 'border-primary bg-muted/30' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      {mode === 'reference' && hasDetails && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="size-5 p-0 text-muted-foreground"
                          onClick={(e) =>
                            toggleExpand(topic.id, {
                              expandAllSub: e.altKey,
                              expandAll: e.ctrlKey || e.metaKey,
                            })
                          }
                          title={
                            isExpanded
                              ? '접기 (Alt+클릭: 하위 전체, Ctrl+클릭: 모든 항목)'
                              : '펼치기 (Alt+클릭: 하위 전체, Ctrl+클릭: 모든 항목)'
                          }
                        >
                          {isExpanded ? (
                            <ChevronDown className="size-3.5" />
                          ) : (
                            <ChevronRight className="size-3.5" />
                          )}
                        </Button>
                      )}
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left"
                        onClick={() => setSelectedTopicId(topic.id)}
                        onDoubleClick={() => setEditingTopic(topic)}
                        title="클릭하여 선택, 더블클릭하여 토픽 편집"
                      >
                        <div className="truncate font-medium">{topicLabel(topic)}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {mode === 'reference' ? (
                            <>
                              마커 {topicMarkers.length}개
                              {topicCrossRefs.length > 0
                                ? ` · 상호 참조 ${topicCrossRefs.length}개`
                                : ''}
                            </>
                          ) : topicMarkers.length === 0 && topicCrossRefs.length === 0 ? (
                            '미사용'
                          ) : (
                            ''
                          )}
                        </div>
                      </button>
                      <div className="flex items-center gap-0.5">
                        {mode === 'reference' && firstMarker !== undefined && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="size-6 p-0 text-muted-foreground"
                            onClick={() => editManager?.goToIndexMarker(firstMarker.id)}
                            title="선택한 마커로 이동"
                          >
                            <ArrowRight className="size-3.5" />
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="size-6 p-0 text-muted-foreground"
                          onClick={() => editManager?.duplicateIndexTopic(topic.id)}
                          title="토픽 복제"
                        >
                          <Copy className="size-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="size-6 p-0 text-muted-foreground hover:text-destructive"
                          onClick={() => editManager?.deleteIndexTopic(topic.id)}
                          title="토픽 삭제"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </div>

                    {mode === 'reference' && isExpanded && hasDetails && (
                      <div className="space-y-1 border-t pt-1 pl-5">
                        {topicMarkers.map((mk, idx) => {
                          const status = previewStatuses.map.get(mk.id);
                          const badge =
                            status !== undefined && status !== 'ok'
                              ? STATUS_BADGE_MAP[status]
                              : undefined;
                          const pageText = pageTextByMarker.get(mk.id) ?? '';
                          return (
                            <div
                              key={mk.id}
                              className="flex items-center justify-between gap-1 text-[11px]"
                            >
                              <button
                                type="button"
                                className="flex-1 truncate text-left hover:underline"
                                onClick={() => setEditingMarker(mk)}
                                title={`페이지 참조 편집 (${mk.pageRangeType})`}
                              >
                                {pageText.length > 0 ? (
                                  <span className="font-medium">{pageText}</span>
                                ) : (
                                  <span className="text-muted-foreground">번호 없음</span>
                                )}
                                {badge !== undefined && (
                                  <span className="ml-1 rounded bg-destructive/15 px-1 py-0.5 text-[10px] font-semibold text-destructive">
                                    {badge}
                                  </span>
                                )}
                              </button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="size-5 p-0 text-muted-foreground"
                                onClick={() => editManager?.goToIndexMarker(mk.id)}
                                title={`참조 #${idx + 1} 위치로 이동`}
                              >
                                <ArrowRight className="size-3" />
                              </Button>
                            </div>
                          );
                        })}
                        {topicCrossRefs.map((cr, idx) => {
                          const target = topicById.get(cr.targetTopicId);
                          const prefix =
                            cr.type === 'custom'
                              ? cr.label ?? '사용자 정의'
                              : CROSS_REF_LABELS[cr.type];
                          return (
                            <button
                              key={`${cr.type}-${cr.targetTopicId}-${idx}`}
                              type="button"
                              className="block w-full truncate text-left text-[11px] text-muted-foreground hover:underline"
                              onClick={() => setEditingTopic(topic)}
                            >
                              {prefix}: {target ? topicLabel(target) : cr.targetTopicId}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>

      <IndexReferenceDialog open={refOpen} onOpenChange={setRefOpen} pageData={pageData} />
      <IndexGenerateDialog open={genOpen} onOpenChange={setGenOpen} pageData={pageData} />
      <IndexSortOptionsDialog open={sortOpen} onOpenChange={setSortOpen} currentMode={sortMode} />
      <IndexTopicDialog
        open={editingTopic !== undefined}
        onOpenChange={(v) => {
          if (!v) setEditingTopic(undefined);
        }}
        topic={editingTopic}
        pageData={pageData}
      />
      <IndexMarkerDialog
        open={editingMarker !== undefined}
        onOpenChange={(v) => {
          if (!v) setEditingMarker(undefined);
        }}
        marker={editingMarker}
        pageData={pageData}
      />
    </div>
  );
};
