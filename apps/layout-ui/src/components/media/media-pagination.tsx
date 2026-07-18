import * as React from 'react';
import { Button } from '@/components/ui/button';

export type MediaPaginationProps = {
  page: number;
  pageCount: number;
  total: number;
  onPrevPage: () => void;
  onNextPage: () => void;
};

export const MediaPagination = ({
  page,
  pageCount,
  total,
  onPrevPage,
  onNextPage,
}: MediaPaginationProps): React.ReactElement => (
  <div className="flex shrink-0 items-center justify-between border-t pt-2">
    <span className="text-sm text-muted-foreground">
      총 {total}건 | {page}/{pageCount}페이지
    </span>
    <div className="flex gap-2">
      <Button variant="outline" size="sm" disabled={page <= 1} onClick={onPrevPage}>
        이전
      </Button>
      <Button variant="outline" size="sm" disabled={page >= pageCount} onClick={onNextPage}>
        다음
      </Button>
    </div>
  </div>
);
