import * as React from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';
import {
  DEFAULT_CROSS_REF_FORMATS,
  type CrossReferenceBuildingBlock,
  type DocumentData,
} from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';
import { Plus, Trash2 } from 'lucide-react';

export type CrossRefFormatDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

type BlockType = CrossReferenceBuildingBlock['type'];

const BLOCK_TYPES: readonly { value: BlockType; label: string }[] = [
  { value: 'text', label: '고정 텍스트' },
  { value: 'fullPara', label: '전체 단락' },
  { value: 'paraText', label: '단락 텍스트' },
  { value: 'paraNum', label: '단락 번호' },
  { value: 'pageNum', label: '페이지 번호' },
  { value: 'sectionName', label: '섹션 이름' },
  { value: 'chapterNum', label: '챕터 번호' },
  { value: 'partialPara', label: '부분 단락(구분자)' },
];

const BLOCK_LABEL_BY_TYPE = new Map<BlockType, string>(
  BLOCK_TYPES.map((b) => [b.value, b.label]),
);

const NONE_CHAR_STYLE_VALUE = '__none__';

type DraftBlock = CrossReferenceBuildingBlock & { _key: string };

const makeDefaultBlocks = (): DraftBlock[] => [
  { _key: crypto.randomUUID(), type: 'text', value: '"' },
  { _key: crypto.randomUUID(), type: 'paraText' },
  { _key: crypto.randomUUID(), type: 'text', value: '" ' },
  { _key: crypto.randomUUID(), type: 'pageNum' },
  { _key: crypto.randomUUID(), type: 'text', value: '페이지' },
];

export const CrossRefFormatDialog: React.FC<CrossRefFormatDialogProps> = ({
  open,
  onOpenChange,
  pageData,
}) => {
  const editManager = useEditManagerContext();
  const formats = pageData?.crossReferenceFormats ?? DEFAULT_CROSS_REF_FORMATS;
  const charStyles = React.useMemo(
    () => (pageData?.styles ?? []).filter((s) => s.type === 'character').map((s) => s.name),
    [pageData?.styles],
  );
  const charStyleItems = React.useMemo(
    () => [
      { value: NONE_CHAR_STYLE_VALUE, label: '없음(참조 기본)' },
      ...charStyles.map((n) => ({ value: n, label: n })),
    ],
    [charStyles],
  );
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [name, setName] = React.useState('새 사용자 형식');
  const [blocks, setBlocks] = React.useState<DraftBlock[]>(makeDefaultBlocks);

  React.useEffect(() => {
    if (!open) return;
    setEditingId(null);
    setName('새 사용자 형식');
    setBlocks(makeDefaultBlocks());
  }, [open]);

  const handleLoadFormat = (fmtId: string): void => {
    const found = formats.find((f) => f.id === fmtId);
    if (!found) return;
    setEditingId(found.id);
    setName(found.name);
    setBlocks(found.buildingBlocks.map((b) => ({ ...b, _key: crypto.randomUUID() })));
  };

  const handleAddBlock = (type: BlockType): void => {
    const _key = crypto.randomUUID();
    const added: DraftBlock =
      type === 'text'
        ? { _key, type: 'text', value: ' ' }
        : type === 'partialPara'
          ? { _key, type: 'partialPara', delimiter: ':' }
          : { _key, type };
    setBlocks((prev) => [...prev, added]);
  };

  const updateBlockCharStyle = (key: string, styleName: string | null): void => {
    setBlocks((prev) =>
      prev.map((x) => {
        if (x._key !== key) return x;
        if (styleName === null) {
          const { characterStyleName: _omit, ...rest } = x;
          return rest as DraftBlock;
        }
        return { ...x, characterStyleName: styleName };
      }),
    );
  };

  const handleSaveFormat = (): void => {
    const trimmed = name.trim();
    if (!trimmed || blocks.length === 0) return;
    const isPreset = editingId !== null && DEFAULT_CROSS_REF_FORMATS.some((d) => d.id === editingId);
    const id = editingId && !isPreset ? editingId : `custom-${crypto.randomUUID()}`;
    const cleanBlocks: CrossReferenceBuildingBlock[] = blocks.map(({ _key, ...rest }) => rest);
    editManager?.upsertCrossReferenceFormat({ id, name: trimmed, buildingBlocks: cleanBlocks });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[540px]">
        <DialogHeader>
          <DialogTitle>상호 참조 형식 관리</DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          <div className="space-y-1">
            <Label className="text-xs">등록된 형식 (클릭하여 편집 또는 복제)</Label>
            <div className="max-h-28 space-y-1 overflow-auto rounded border p-1.5">
              {formats.map((f) => (
                <div key={f.id} className="flex items-center justify-between gap-2 px-1 py-0.5">
                  <button
                    type="button"
                    onClick={() => handleLoadFormat(f.id)}
                    className="truncate text-left hover:underline"
                  >
                    {f.name}
                    {editingId === f.id ? ' (편집 중)' : ''}
                  </button>
                  {!DEFAULT_CROSS_REF_FORMATS.some((d) => d.id === f.id) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="size-5 p-0 text-muted-foreground hover:text-destructive"
                      onClick={() => editManager?.deleteCrossReferenceFormat(f.id)}
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs">{editingId ? '형식 이름 수정' : '새 형식 이름'}</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label className="text-xs">구성 블록</Label>
              <Select
                value={null}
                items={BLOCK_TYPES}
                onValueChange={(v) => {
                  if (v) handleAddBlock(v as BlockType);
                }}
              >
                <SelectTrigger className="w-40 text-[11px]">
                  <Plus className="mr-1 size-3" />
                  <SelectValue placeholder="블록 추가" />
                </SelectTrigger>
                <SelectContent>
                  {BLOCK_TYPES.map((bt) => (
                    <SelectItem key={bt.value} value={bt.value}>
                      {bt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="max-h-40 space-y-1.5 overflow-auto rounded border p-1.5">
              {blocks.map((b) => (
                <div key={b._key} className="flex items-center gap-2">
                  <span className="w-28 shrink-0 text-[11px] font-medium">
                    {BLOCK_LABEL_BY_TYPE.get(b.type) ?? b.type}
                  </span>
                  {b.type === 'text' && (
                    <Input
                      value={b.value ?? ''}
                      onChange={(e) =>
                        setBlocks((prev) =>
                          prev.map((x) => (x._key === b._key ? { ...x, value: e.target.value } : x)),
                        )
                      }
                      className="flex-1 text-xs"
                    />
                  )}
                  {b.type === 'partialPara' && (
                    <div className="flex flex-1 items-center gap-2">
                      <Input
                        value={b.delimiter ?? ''}
                        placeholder="구분자(예: :)"
                        onChange={(e) =>
                          setBlocks((prev) =>
                            prev.map((x) =>
                              x._key === b._key ? { ...x, delimiter: e.target.value } : x,
                            ),
                          )
                        }
                        className="flex-1 text-xs"
                      />
                      <label className="flex items-center gap-1 text-[11px]">
                        <Checkbox
                          checked={b.includeDelimiter === true}
                          onCheckedChange={(v) =>
                            setBlocks((prev) =>
                              prev.map((x) =>
                                x._key === b._key ? { ...x, includeDelimiter: v === true } : x,
                              ),
                            )
                          }
                        />
                        구분자 포함
                      </label>
                    </div>
                  )}
                  <Select
                    value={b.characterStyleName ?? NONE_CHAR_STYLE_VALUE}
                    items={charStyleItems}
                    onValueChange={(v) =>
                      updateBlockCharStyle(b._key, v && v !== NONE_CHAR_STYLE_VALUE ? v : null)
                    }
                  >
                    <SelectTrigger className="w-32 text-[11px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {charStyleItems.map((it) => (
                        <SelectItem key={it.value} value={it.value}>
                          {it.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="size-6 p-0"
                    onClick={() => setBlocks((prev) => prev.filter((x) => x._key !== b._key))}
                  >
                    <Trash2 className="size-3" />
                  </Button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            닫기
          </Button>
          <Button
            size="sm"
            disabled={name.trim().length === 0 || blocks.length === 0}
            onClick={handleSaveFormat}
          >
            {editingId && !DEFAULT_CROSS_REF_FORMATS.some((d) => d.id === editingId)
              ? '형식 업데이트'
              : '새 형식 저장'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
