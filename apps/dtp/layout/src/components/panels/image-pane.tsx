import * as React from 'react';
import type { ColumnDef } from '@publix/ui';
import { FileIcon, Plus } from 'lucide-react';
import {
  ApiError,
  buildQueryString,
  createLogger,
  fetchApi,
  fetchBlob,
  getErrorMessage,
} from '@publix/core';
import type { AssetListResponse, AssetResponse, AssetVersionListResponse } from '@publix/dtp-dto';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  DataTable,
  DataTableColumnHeader,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Switch,
  toast,
} from '@publix/ui';
import {
  EditorContextMenu,
  useEditManagerContext,
  type ContextMenuItemDescriptor,
  type PanelSlotProps,
} from '@publix/layout-editor';
import { useEditorContext } from './editor-context';
import { addImageToPlaceGun } from './place-gun-helpers';

const logger = createLogger('EditorAssetPane');

type AssetThumbnailProps = {
  asset: AssetResponse;
};

/**
 * 자산의 현재 버전 프록시 이미지를 블롭 URL로 로드해 썸네일을 렌더한다.
 *
 * @param props.asset - 썸네일을 표시할 자산.
 * @returns 썸네일 엘리먼트 (로드 실패 시 자리표시자).
 * @throws 이 컴포넌트는 throw하지 않는다 — 로드 실패는 자리표시자로 폴백한다.
 */
function AssetThumbnail({ asset }: AssetThumbnailProps): React.ReactElement {
  const [src, setSrc] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setSrc(null);
    void (async () => {
      try {
        const buffer = await fetchBlob(
          `/assets/${asset.uid}/versions/${asset.currentVersionNo}/proxy`,
        );
        if (cancelled) return;
        objectUrl = URL.createObjectURL(new Blob([buffer]));
        setSrc(objectUrl);
      } catch {
        if (!cancelled) setSrc(null);
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    };
  }, [asset.uid, asset.currentVersionNo]);

  if (src === null) {
    return (
      <div className="flex size-8 shrink-0 items-center justify-center rounded bg-muted">
        <FileIcon className="size-4 text-muted-foreground" />
      </div>
    );
  }
  return <img src={src} alt={asset.name} className="size-8 shrink-0 rounded object-cover" />;
}

const assetPaneColumns: ColumnDef<AssetResponse>[] = [
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="이름" />,
    cell: ({ row }) => (
      <div className="flex items-center gap-2">
        <AssetThumbnail asset={row.original} />
        <span className="truncate">{row.original.name}</span>
      </div>
    ),
  },
  {
    accessorKey: 'mimeType',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="유형" />,
  },
  {
    accessorKey: 'currentVersionNo',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="버전" />,
  },
  {
    accessorKey: 'tags',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="태그" />,
    cell: ({ row }) => row.original.tags.join(', '),
  },
];

type AssetFormState = {
  name: string;
  tags: string;
  skipPathExtraction: boolean;
};

const EMPTY_FORM: AssetFormState = { name: '', tags: '', skipPathExtraction: false };

/**
 * DTP 화상(자산) 사이드바 패널 — 제목 스코프 자산을 나열·업로드·삭제하고
 * Place Gun에 장전한다. 배치 시 최신 버전(`currentVersionNo`)을 조회해 변환한다.
 *
 * @param _props - `@publix/layout-editor` 사이드바가 공급하는 패널 props (미사용).
 * @returns 화상 패널 엘리먼트.
 * @throws 이 컴포넌트는 throw하지 않는다 — fetch 오류는 인라인으로 렌더한다.
 */
export function AssetPane(_props: PanelSlotProps): React.ReactElement {
  const editorContext = useEditorContext();
  const titleUid = editorContext?.titleUid;
  const editManager = useEditManagerContext();

  const [data, setData] = React.useState<AssetListResponse>({ items: [], total: 0 });
  const [selectedAsset, setSelectedAsset] = React.useState<AssetResponse | null>(null);
  const [uploadOpen, setUploadOpen] = React.useState(false);
  const [form, setForm] = React.useState<AssetFormState>(EMPTY_FORM);
  const [file, setFile] = React.useState<File | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [contextMenuOpen, setContextMenuOpen] = React.useState(false);
  const [contextMenuAnchor, setContextMenuAnchor] = React.useState<DOMRect | null>(null);

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!titleUid) {
      setData({ items: [], total: 0 });
      return;
    }
    try {
      const qs = buildQueryString({ titleUid, scope: 'TITLE' });
      const result = await fetchApi<AssetListResponse>(`/assets${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `화상 목록을 불러올 수 없습니다. ${getErrorMessage(err)}`
          : '화상 목록을 불러올 수 없습니다.';
      toast.add({ type: 'error', description: message });
      logger.error('Failed to load assets', { err });
    }
  }, [titleUid]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const startUpload = React.useCallback((): void => {
    setForm(EMPTY_FORM);
    setFile(null);
    setUploadOpen(true);
  }, []);

  const closeUpload = React.useCallback((): void => {
    setUploadOpen(false);
    setForm(EMPTY_FORM);
    setFile(null);
  }, []);

  const placeImage = React.useCallback(
    async (asset: AssetResponse): Promise<void> => {
      if (!editManager) return;
      try {
        const versions = await fetchApi<AssetVersionListResponse>(
          `/assets/${asset.uid}/versions`,
        );
        const version = versions?.items.find((item) => item.versionNo === asset.currentVersionNo);
        if (version === undefined) {
          toast.add({ type: 'error', description: '최신 버전을 찾을 수 없습니다.' });
          return;
        }
        addImageToPlaceGun(editManager, asset, version);
      } catch (err) {
        toast.add({ type: 'error', description: getErrorMessage(err) });
        logger.error('Failed to place asset', { err });
      }
    },
    [editManager],
  );

  const handleRowDoubleClick = React.useCallback(
    (asset: AssetResponse): void => {
      void placeImage(asset);
    },
    [placeImage],
  );

  const handleRowContextMenu = React.useCallback((asset: AssetResponse, event: React.MouseEvent): void => {
    setSelectedAsset(asset);
    setContextMenuAnchor(new DOMRect(event.clientX, event.clientY, 0, 0));
    setContextMenuOpen(true);
  }, []);

  const handleContextMenuDelete = React.useCallback((asset: AssetResponse): void => {
    setSelectedAsset(asset);
    setDeleteAlertOpen(true);
  }, []);

  const contextMenuItems = React.useMemo<ContextMenuItemDescriptor[]>(() => {
    if (!selectedAsset) {
      return [
        {
          type: 'item',
          label: 'Place Gun에 추가',
          onSelect: (): void => {},
          disabled: true,
        },
      ];
    }
    return [
      {
        type: 'item',
        label: 'Place Gun에 추가',
        onSelect: (): void => {
          void placeImage(selectedAsset);
        },
      },
      { type: 'separator' },
      {
        type: 'item',
        label: '삭제',
        onSelect: (): void => {
          handleContextMenuDelete(selectedAsset);
        },
        destructive: true,
      },
    ];
  }, [selectedAsset, placeImage, handleContextMenuDelete]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      if (!titleUid) {
        toast.add({ type: 'error', description: '제목 정보가 없습니다.' });
        return;
      }
      if (form.name.trim() === '') {
        toast.add({ type: 'error', description: '이름을 입력하세요.' });
        return;
      }
      if (file === null) {
        toast.add({ type: 'error', description: '파일을 선택하세요.' });
        return;
      }
      setSubmitting(true);
      try {
        const tags = form.tags
          .split(',')
          .map((tag) => tag.trim())
          .filter((tag) => tag.length > 0);
        const fd = new FormData();
        fd.append('file', file);
        fd.append('name', form.name);
        fd.append('titleUid', titleUid);
        fd.append('tags', JSON.stringify(tags));
        fd.append('skipPathExtraction', String(form.skipPathExtraction));
        await fetchApi<AssetResponse>('/assets', { method: 'POST', body: fd });
        await refreshData();
        closeUpload();
      } catch (err) {
        toast.add({ type: 'error', description: getErrorMessage(err) });
        logger.error('Failed to upload asset', { err });
      } finally {
        setSubmitting(false);
      }
    },
    [titleUid, form, file, refreshData, closeUpload],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    const target = selectedAsset;
    if (!target) return;
    setSubmitting(true);
    try {
      await fetchApi(`/assets/${target.uid}`, { method: 'DELETE' });
      await refreshData();
      setDeleteAlertOpen(false);
      setSelectedAsset(null);
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err) });
      logger.error('Failed to delete asset', { err });
    } finally {
      setSubmitting(false);
    }
  }, [selectedAsset, refreshData]);

  return (
    <div className="flex h-full flex-col gap-2 p-2">
      <div className="flex items-center gap-1.5">
        <div className="flex-1" />
        <Button type="button" onClick={startUpload} disabled={!titleUid}>
          <Plus className="size-4" />
          업로드
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <>
          <div
            className="flex h-full flex-col overflow-hidden"
            onContextMenu={(e) => {
              e.preventDefault();
              setContextMenuAnchor(new DOMRect(e.clientX, e.clientY, 0, 0));
              setContextMenuOpen(true);
            }}
          >
            <DataTable
              columns={assetPaneColumns}
              data={data.items}
              hidePagination
              onRowDoubleClick={handleRowDoubleClick}
              onRowContextMenu={handleRowContextMenu}
            />
          </div>
          <EditorContextMenu
            open={contextMenuOpen}
            anchorRect={contextMenuAnchor}
            items={contextMenuItems}
            onClose={() => setContextMenuOpen(false)}
          />
        </>
      </div>

      <Dialog open={uploadOpen} onOpenChange={setUploadOpen} disablePointerDismissal>
        <DialogContent className="sm:max-w-lg" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>화상 업로드</DialogTitle>
            <DialogDescription>제목 스코프에 새 화상(자산)을 업로드합니다.</DialogDescription>
          </DialogHeader>
          <form id="asset-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="asset-name">
                이름 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="asset-name"
                value={form.name}
                onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                placeholder="화상 이름을 입력하세요"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="asset-tags">태그</Label>
              <Input
                id="asset-tags"
                value={form.tags}
                onChange={(event) => setForm((prev) => ({ ...prev, tags: event.target.value }))}
                placeholder="쉼표로 구분 (예: 표지, 컬러)"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="asset-file">
                파일 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="asset-file"
                type="file"
                accept="image/*"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="asset-skip-path-extraction" className="shrink-0">
                Path 제외
              </Label>
              <Switch
                id="asset-skip-path-extraction"
                checked={form.skipPathExtraction}
                onCheckedChange={(checked) =>
                  setForm((prev) => ({ ...prev, skipPathExtraction: checked === true }))
                }
              />
            </div>
          </form>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="asset-form" disabled={submitting}>
              {submitting ? '업로드 중...' : '업로드'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>화상 삭제</AlertDialogTitle>
            <AlertDialogDescription>
              &quot;{selectedAsset?.name}&quot; 화상을 삭제하시겠습니까? 이 작업은 되돌릴 수
              없습니다.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>취소</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void handleDelete()} disabled={submitting}>
              {submitting ? '삭제 중...' : '삭제'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
