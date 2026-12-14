import * as React from 'react';
import { Button } from '@publix/ui';
import { evaluateCrossReference, type DocumentData, type DocumentEngine } from 'layout-element/react';
import { AlertCircle, CheckCircle2, RefreshCw, Plus, Anchor, Trash2, Unlink } from 'lucide-react';
import { useEditManagerContext } from '../../contexts';
import { CrossRefInsertDialog } from '../dialog';

export type CrossReferencesPaneProps = {
  pageData?: DocumentData;
};

export const CrossReferencesPane: React.FC<CrossReferencesPaneProps> = ({ pageData }) => {
  const editManager = useEditManagerContext();
  const [insertOpen, setInsertOpen] = React.useState(false);

  const liveDocEngine = (
    editManager?.pageEl?.closest('x-layout-document') as { engine?: DocumentEngine } | null | undefined
  )?.engine;

  const crossReferences = pageData?.crossReferences ?? [];
  const textAnchors = pageData?.textAnchors ?? [];
  const hasFocusedTextFrame = Boolean(editManager?.focusedTextFrame) && !editManager?.focusedNote;

  const evaluations = React.useMemo(() => {
    if (!pageData) return [];
    return crossReferences.map((xref) => ({
      xref,
      eval: evaluateCrossReference(pageData, xref, liveDocEngine),
    }));
  }, [pageData, crossReferences, liveDocEngine]);

  React.useEffect(() => {
    return () => {
      editManager?.setCrossReferenceHighlight(null);
    };
  }, [editManager]);

  return (
    <div className="flex h-full flex-col gap-2 p-2 text-xs">
      <div className="flex items-center justify-between gap-1 border-b pb-2">
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          disabled={!hasFocusedTextFrame}
          onClick={() => setInsertOpen(true)}
        >
          <Plus className="mr-1 size-3.5" />
          상호 참조 삽입…
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          disabled={crossReferences.length === 0}
          onClick={() => editManager?.updateCrossReferences()}
          title="모든 상호 참조 갱신"
        >
          <RefreshCw className="mr-1 size-3.5" />
          모두 갱신
        </Button>
      </div>

      <div className="flex items-center justify-between border-b pb-2">
        <span className="text-muted-foreground">현재 커서 위치</span>
        <Button
          size="sm"
          variant="outline"
          className="h-6 px-2 text-[11px]"
          disabled={!hasFocusedTextFrame}
          onClick={() => {
            const name = `앵커 ${textAnchors.length + 1}`;
            editManager?.insertTextAnchor(name);
          }}
        >
          <Anchor className="mr-1 size-3" />
          앵커 삽입
        </Button>
      </div>

      <div className="flex-1 space-y-1.5 overflow-auto">
        {evaluations.length === 0 ? (
          <div className="py-6 text-center text-muted-foreground">
            문서에 삽입된 상호 참조가 없습니다.
          </div>
        ) : (
          evaluations.map(({ xref, eval: ev }) => (
            <div
              key={xref.id}
              className="flex cursor-pointer items-start justify-between gap-2 rounded border px-2 py-1.5 hover:bg-muted/40"
              onMouseEnter={() => editManager?.setCrossReferenceHighlight({ type: 'reference', id: xref.id })}
              onMouseLeave={() => editManager?.setCrossReferenceHighlight(null)}
              onDoubleClick={() => editManager?.focusCrossReferenceSource(xref.id)}
            >
              <div
                role="button"
                tabIndex={0}
                className="min-w-0 flex-1 outline-none focus-visible:underline"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    editManager?.focusCrossReferenceSource(xref.id);
                  }
                }}
              >
                <div className="truncate font-medium">
                  {ev.text || xref.lastResolvedText || '(빈 참조)'}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {xref.destinationType === 'textAnchor' ? '텍스트 앵커' : '문단'} ·{' '}
                  {ev.target ? `${ev.target.pageNumber}p` : '대상 없음'}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {ev.status === 'ok' && (
                  <CheckCircle2 className="size-3.5 text-emerald-600" />
                )}
                {ev.status === 'outOfDate' && (
                  <AlertCircle className="size-3.5 text-amber-500" />
                )}
                {ev.status === 'unresolved' && (
                  <AlertCircle className="size-3.5 text-destructive" />
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="size-5 p-0 text-muted-foreground hover:text-primary"
                  title="일반 텍스트로 변환"
                  onDoubleClick={(e) => e.stopPropagation()}
                  onClick={() => {
                    editManager?.setCrossReferenceHighlight(null);
                    editManager?.convertCrossReferenceToText(xref.id);
                  }}
                >
                  <Unlink className="size-3" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="size-5 p-0 text-muted-foreground hover:text-destructive"
                  title="상호 참조 삭제"
                  onDoubleClick={(e) => e.stopPropagation()}
                  onClick={() => {
                    editManager?.setCrossReferenceHighlight(null);
                    editManager?.deleteCrossReference(xref.id);
                  }}
                >
                  <Trash2 className="size-3" />
                </Button>
              </div>
            </div>
          ))
        )}

        {textAnchors.length > 0 && (
          <div className="mt-3 border-t pt-2">
            <div className="mb-1 text-[11px] font-medium text-muted-foreground">
              텍스트 앵커 ({textAnchors.length})
            </div>
            <div className="space-y-1">
              {textAnchors.map((anc) => (
                <div
                  key={anc.id}
                  className="flex cursor-pointer items-center justify-between gap-1 rounded border px-2 py-1 text-[11px] hover:bg-muted/40"
                  onMouseEnter={() => editManager?.setCrossReferenceHighlight({ type: 'anchor', id: anc.id })}
                  onMouseLeave={() => editManager?.setCrossReferenceHighlight(null)}
                  onDoubleClick={() => editManager?.focusTextAnchorInBody(anc.id)}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    className="min-w-0 flex-1 truncate outline-none focus-visible:underline"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        editManager?.focusTextAnchorInBody(anc.id);
                      }
                    }}
                  >
                    {anc.name}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="text-muted-foreground">{anc.id.slice(0, 8)}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="size-5 p-0 text-muted-foreground hover:text-destructive"
                      title="텍스트 앵커 삭제"
                      onDoubleClick={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        editManager?.setCrossReferenceHighlight(null);
                        editManager?.deleteTextAnchor(anc.id);
                      }}
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <CrossRefInsertDialog
        open={insertOpen}
        onOpenChange={setInsertOpen}
        pageData={pageData}
      />
    </div>
  );
};
