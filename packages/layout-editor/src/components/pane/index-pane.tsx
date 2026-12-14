import * as React from 'react';
import { Button } from '@publix/ui';
import { compareIndexTopics, type DocumentData } from 'layout-element/react';
import { Plus, BookOpen, Trash2 } from 'lucide-react';
import { useEditManagerContext } from '../../contexts';
import { IndexGenerateDialog, IndexReferenceDialog } from '../dialog';

export type IndexPaneProps = {
  pageData?: DocumentData;
};

export const IndexPane: React.FC<IndexPaneProps> = ({ pageData }) => {
  const editManager = useEditManagerContext();
  const [refOpen, setRefOpen] = React.useState(false);
  const [genOpen, setGenOpen] = React.useState(false);

  const topics = React.useMemo(
    () => [...(pageData?.indexTopics ?? [])].sort(compareIndexTopics),
    [pageData?.indexTopics],
  );
  const markers = pageData?.indexMarkers ?? [];
  const hasFocusedTextFrame = Boolean(editManager?.focusedTextFrame) && !editManager?.focusedNote;

  const markerListByTopic = React.useMemo(() => {
    const map = new Map<string, typeof markers>();
    for (const m of markers) {
      const list = map.get(m.topicId);
      if (list) list.push(m);
      else map.set(m.topicId, [m]);
    }
    return map;
  }, [markers]);

  return (
    <div className="flex h-full flex-col gap-2 p-2 text-xs">
      <div className="flex items-center justify-between gap-1 border-b pb-2">
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          disabled={!hasFocusedTextFrame}
          onClick={() => setRefOpen(true)}
        >
          <Plus className="mr-1 size-3.5" />
          새 색인 항목…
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

      <div className="flex-1 space-y-1.5 overflow-auto">
        {topics.length === 0 ? (
          <div className="py-6 text-center text-muted-foreground">
            등록된 색인 항목이 없습니다.
          </div>
        ) : (
          topics.map((topic) => {
            const topicMarkers = markerListByTopic.get(topic.id) ?? [];
            return (
              <div
                key={topic.id}
                className="space-y-1 rounded border px-2 py-1.5 hover:bg-muted/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">
                      {topic.levels.filter(Boolean).join(' › ')}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      마커 {topicMarkers.length}개
                      {topic.crossRefs && topic.crossRefs.length > 0
                        ? ` · 상호 참조 ${topic.crossRefs.length}개`
                        : ''}
                    </div>
                  </div>
                  {topicMarkers.length > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="size-6 p-0 text-muted-foreground hover:text-destructive"
                      onClick={() => editManager?.deleteIndexMarkersForTopic(topic.id)}
                      title="이 토픽의 모든 마커 삭제"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                </div>
                {topicMarkers.length > 1 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {topicMarkers.map((mk, idx) => (
                      <Button
                        key={mk.id}
                        type="button"
                        variant="ghost"
                        className="h-auto inline-flex items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-[10px] hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => editManager?.deleteIndexMarker(mk.id)}
                        title={`마커 #${idx + 1} (${mk.pageRangeType}) 삭제`}
                      >
                        #{idx + 1} ×
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <IndexReferenceDialog
        open={refOpen}
        onOpenChange={setRefOpen}
        pageData={pageData}
      />
      <IndexGenerateDialog
        open={genOpen}
        onOpenChange={setGenOpen}
        pageData={pageData}
      />
    </div>
  );
};
