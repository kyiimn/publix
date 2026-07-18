import * as React from 'react';
import { FileIcon } from 'lucide-react';
import { fetchBlob, arrayBufferToBase64 } from '@/lib/api';
import { formatDateTime, pxToMm } from '@/lib/utils';
import { Separator } from '@/components/ui/separator';
import type { MediaItem, MediaType } from './types';
import { getMimeType } from './utils';

export type MediaDetailSidebarProps = {
  media: MediaItem;
  mediaType: MediaType;
};

export const MediaDetailSidebar = ({ media, mediaType }: MediaDetailSidebarProps): React.ReactElement => {
  const [thumbnail, setThumbnail] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const buffer = await fetchBlob(`/storage/${mediaType}/${media.uid}?variant=thumb`);
        if (!cancelled) {
          const base64 = arrayBufferToBase64(buffer);
          const mimeType = getMimeType(media.extension);
          setThumbnail(`data:${mimeType};base64,${base64}`);
        }
      } catch {
        // ignore
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [media.uid, media.extension, mediaType]);

  return (
    <div className="flex w-72 shrink-0 flex-col gap-2 overflow-auto border-l pl-4">
      <div className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-muted">
        {loading ? (
          <div className="text-xs text-muted-foreground">로딩...</div>
        ) : thumbnail ? (
          <img src={thumbnail} alt={media.title} className="h-full w-full object-contain" />
        ) : (
          <div className="flex flex-col items-center gap-1 text-muted-foreground">
            <FileIcon className="h-12 w-12" />
            <span className="text-xs uppercase">{media.extension}</span>
          </div>
        )}
      </div>
      <div className="text-xl font-medium">{media.title}</div>
      {media.description && (
        <div className="text-base text-muted-foreground">{media.description}</div>
      )}
      <Separator />
      <div className="space-y-1.5 text-sm text-muted-foreground">
        <div>게재일: {media.pubDate}</div>
        <div>면: {media.page}</div>
        <div>판: {media.editionName}</div>
        <div>섹션: {media.sectionName}</div>
        {media.regionName && (
          <div>{mediaType === 'ad' ? '광고지역' : '지역'}: {media.regionName}</div>
        )}
        <div>구분: {media.typeLabel}</div>
        <div>분류: {media.baseCode}</div>
        <div>크기: {pxToMm(media.width, media.resolution)}×{pxToMm(media.height, media.resolution)}mm ({media.width}×{media.height}px)</div>
        <div>해상도: {media.resolution} DPI</div>
        <div>색상: {media.colorType}</div>
        <div>파일: {media.extension} ({(media.fileSize / 1024).toFixed(1)} KB)</div>
        <div>버전: {media.version}</div>
        {media.createdUserName && <div>등록자: {media.createdUserName}</div>}
        <div>등록일: {formatDateTime(media.createdAt)}</div>
        {media.updatedUserName && <div>수정자: {media.updatedUserName}</div>}
        <div>수정일: {formatDateTime(media.updatedAt)}</div>
      </div>
    </div>
  );
};
