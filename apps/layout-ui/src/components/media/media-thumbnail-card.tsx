import * as React from 'react';
import { FileIcon, PencilIcon, TrashIcon } from 'lucide-react';
import { fetchBlob, arrayBufferToBase64 } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import type { MediaItem, MediaType } from './types';
import { getMimeType } from './utils';

export type MediaThumbnailCardProps = {
  media: MediaItem;
  mediaType: MediaType;
  selected: boolean;
  onClick: () => void;
  onDoubleClick: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
};

export const MediaThumbnailCard = ({
  media,
  mediaType,
  selected,
  onClick,
  onDoubleClick,
  onEdit,
  onDelete,
}: MediaThumbnailCardProps): React.ReactElement => {
  const [thumbnail, setThumbnail] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;
    setThumbnail(null);
    setLoading(true);
    void (async () => {
      try {
        const buffer = await fetchBlob(`/storage/${mediaType}/${media.uid}?variant=thumb`);
        if (!cancelled) {
          const base64 = arrayBufferToBase64(buffer);
          const mimeType = getMimeType(media.extension);
          setThumbnail(`data:${mimeType};base64,${base64}`);
        }
      } catch {
        // ignore — placeholder will show
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [media.uid, media.extension, media.updatedAt, mediaType]);

  const card = (
    <div
      className={cn(
        'flex max-w-40 cursor-pointer flex-col gap-1 rounded-lg border p-2 hover:bg-accent',
        selected && 'border-primary ring-2 ring-primary/30',
      )}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <div className="flex h-36 w-36 items-center justify-center overflow-hidden rounded-md bg-muted">
        {loading ? (
          <div className="text-xs text-muted-foreground">로딩...</div>
        ) : thumbnail ? (
          <img src={thumbnail} alt={media.title} className="h-full w-full object-contain" />
        ) : (
          <div className="flex flex-col items-center gap-1 text-muted-foreground">
            <FileIcon className="h-8 w-8" />
            <span className="text-xs uppercase">{media.extension}</span>
          </div>
        )}
      </div>
      <div className="w-full overflow-hidden text-ellipsis whitespace-nowrap text-sm font-medium">{media.title}</div>
      <div className="text-xs text-muted-foreground">
        {media.page}면 | {media.editionName} | {media.typeLabel}
      </div>
    </div>
  );

  if (!onEdit && !onDelete) return card;

  if (!onEdit && !onDelete) return card;

  return (
    <ContextMenu>
      <ContextMenuTrigger className="block">
        {card}
      </ContextMenuTrigger>
      <ContextMenuContent>
        {onEdit && (
          <ContextMenuItem onClick={onEdit}>
            <PencilIcon />
            편집
          </ContextMenuItem>
        )}
        {(onEdit && onDelete) && <ContextMenuSeparator />}
        {onDelete && (
          <ContextMenuItem variant="destructive" onClick={onDelete}>
            <TrashIcon />
            삭제
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
};
