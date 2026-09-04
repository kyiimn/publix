import * as React from 'react';
import { FileIcon } from 'lucide-react';
import type { AdResponse } from '@paper-gen/dto';
import { fetchBlob, arrayBufferToBase64 } from '@/lib/api';
import { formatDateTime, pxToMm } from '@/lib/utils';
import { Separator } from '@/components/ui/separator';
import { getMimeType } from '@/components/media';

type AdDetailSidebarProps = {
  ad: AdResponse;
};

export const AdDetailSidebar = ({ ad }: AdDetailSidebarProps): React.ReactElement => {
  const [thumbnail, setThumbnail] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const buffer = await fetchBlob(`/storage/ad/${ad.uid}?variant=thumb`);
        if (!cancelled) {
          const base64 = arrayBufferToBase64(buffer);
          const mimeType = getMimeType(ad.extension);
          setThumbnail(`data:${mimeType};base64,${base64}`);
        }
      } catch {
        // ignore
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [ad.uid, ad.extension, ad.updatedAt]);

  return (
    <div className="flex w-72 shrink-0 flex-col gap-2 overflow-auto border-l pl-4">
      <div className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-muted">
        {loading ? (
          <div className="text-xs text-muted-foreground">로딩...</div>
        ) : thumbnail ? (
          <img src={thumbnail} alt={ad.title} className="h-full w-full object-contain" />
        ) : (
          <div className="flex flex-col items-center gap-1 text-muted-foreground">
            <FileIcon className="h-12 w-12" />
            <span className="text-xs uppercase">{ad.extension}</span>
          </div>
        )}
      </div>
      <div className="text-xl font-medium truncate">{ad.title}</div>
      {ad.description && (
        <div className="text-base text-muted-foreground wrap-anywhere">{ad.description}</div>
      )}
      <Separator />
      <div className="space-y-1.5 text-sm text-muted-foreground">
        <div>게재일: {ad.pubDate}</div>
        <div>면: {ad.page}</div>
        <div>판: {ad.editionName}</div>
        <div>섹션: {ad.sectionName}</div>
        <div>광고지역: {ad.adRegionName}</div>
        <div>분류: {ad.baseCode}</div>
        <div>크기: {pxToMm(ad.width, ad.resolution)}×{pxToMm(ad.height, ad.resolution)}mm ({ad.width}×{ad.height}px)</div>
        <div>해상도: {ad.resolution} DPI</div>
        <div>색상: {ad.colorType}</div>
        <div>파일: {ad.extension} ({(ad.fileSize / 1024).toFixed(1)} KB)</div>
        {ad.createdUserName && <div>등록자: {ad.createdUserName}</div>}
        <div>등록일: {formatDateTime(ad.createdAt)}</div>
        {ad.updatedUserName && <div>수정자: {ad.updatedUserName}</div>}
        <div>수정일: {formatDateTime(ad.updatedAt)}</div>
      </div>
    </div>
  );
};
