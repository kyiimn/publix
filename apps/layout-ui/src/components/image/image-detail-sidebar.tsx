import * as React from 'react';
import { FileIcon } from 'lucide-react';
import type { ImageResponse, RegionResponse } from '@paper-gen/dto';
import { fetchBlob, arrayBufferToBase64 } from '@/lib/api';
import { formatDateTime, pxToMm } from '@/lib/utils';
import { Separator } from '@/components/ui/separator';
import { getMimeType } from '@/components/media';

type ImageDetailSidebarProps = {
  image: ImageResponse;
  regions: RegionResponse[];
};

export const ImageDetailSidebar = ({ image, regions }: ImageDetailSidebarProps): React.ReactElement => {
  const regionName = image.regionUid
    ? (regions.find((r) => r.uid === image.regionUid)?.name ?? null)
    : null;
  const [thumbnail, setThumbnail] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const buffer = await fetchBlob(`/storage/image/${image.uid}?variant=thumb`);
        if (!cancelled) {
          const base64 = arrayBufferToBase64(buffer);
          const mimeType = getMimeType(image.extension);
          setThumbnail(`data:${mimeType};base64,${base64}`);
        }
      } catch {
        // ignore
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [image.uid, image.extension]);

  return (
    <div className="flex w-72 shrink-0 flex-col gap-2 overflow-auto border-l pl-4">
      <div className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-muted">
        {loading ? (
          <div className="text-xs text-muted-foreground">로딩...</div>
        ) : thumbnail ? (
          <img src={thumbnail} alt={image.title} className="h-full w-full object-contain" />
        ) : (
          <div className="flex flex-col items-center gap-1 text-muted-foreground">
            <FileIcon className="h-12 w-12" />
            <span className="text-xs uppercase">{image.extension}</span>
          </div>
        )}
      </div>
      <div className="text-xl font-medium">{image.title}</div>
      {image.description && (
        <div className="text-base text-muted-foreground">{image.description}</div>
      )}
      <Separator />
      <div className="space-y-1.5 text-sm text-muted-foreground">
        <div>게재일: {image.pubDate}</div>
        <div>면: {image.page}</div>
        <div>판: {image.editionName}</div>
        <div>섹션: {image.sectionName}</div>
        {regionName && <div>지역: {regionName}</div>}
        <div>구분: {image.imageType}</div>
        <div>분류: {image.baseCode}</div>
        <div>크기: {pxToMm(image.width, image.resolution)}×{pxToMm(image.height, image.resolution)}mm ({image.width}×{image.height}px)</div>
        <div>해상도: {image.resolution} DPI</div>
        <div>색상: {image.colorType}</div>
        <div>파일: {image.extension} ({(image.fileSize / 1024).toFixed(1)} KB)</div>
        <div>버전: {image.version}</div>
        {image.createdUserName && <div>등록자: {image.createdUserName}</div>}
        <div>등록일: {formatDateTime(image.createdAt)}</div>
        {image.updatedUserName && <div>수정자: {image.updatedUserName}</div>}
        <div>수정일: {formatDateTime(image.updatedAt)}</div>
      </div>
    </div>
  );
};
