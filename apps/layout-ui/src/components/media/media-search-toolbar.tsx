import * as React from 'react';
import { Plus } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { MediaSelectOption, MediaType } from './types';
import { IMAGE_TYPE_OPTIONS } from './types';
import { getSelectLabel } from './utils';

export type MediaSearchToolbarProps = {
  mediaType: MediaType;
  pubDate: string;
  pageNumber: number | undefined;
  editionUid: string | undefined;
  sectionUid: string | undefined;
  regionUid: string | undefined;
  imageType: 'CUT' | 'IMAGE' | 'GRAPHIC' | undefined;
  isFixed: 'unfixed' | 'fixed';
  search: string;
  inputValue: string;
  onInputChange: (value: string) => void;
  onNavigate: (changes: Record<string, unknown>) => void;
  onToggleFixed: (next: 'unfixed' | 'fixed') => void;
  editions: MediaSelectOption[];
  sections: MediaSelectOption[];
  regions: MediaSelectOption[];
  isFixedMode: boolean;
  optionsLoading: boolean;
  mediaUid: string | null;
  page: number;
  pageCount: number;
  total: number;
  onPrevPage: () => void;
  onNextPage: () => void;
  onCreate: () => void;
  title: string;
  createLabel: string;
  emptyMessage: string;
};

export const MediaSearchToolbar = ({
  mediaType,
  pubDate,
  pageNumber,
  editionUid,
  sectionUid,
  regionUid,
  imageType,
  isFixed,
  inputValue,
  onInputChange,
  onNavigate,
  onToggleFixed,
  editions,
  sections,
  regions,
  isFixedMode,
  optionsLoading,
  mediaUid,
  page,
  pageCount,
  total,
  onPrevPage,
  onNextPage,
  onCreate,
  title,
  createLabel,
}: MediaSearchToolbarProps): React.ReactElement => {
  const baseSearch = React.useMemo(
    () => ({
      pubDate,
      pageNumber,
      editionUid,
      sectionUid,
      regionUid,
      imageType,
      isFixed,
      search: inputValue,
    }),
    [pubDate, pageNumber, editionUid, sectionUid, regionUid, imageType, isFixed, inputValue],
  );

  const navigateToPage = (nextPage: number): void => {
    onNavigate({ page: nextPage });
  };

  return (
    <>
      <div className="mb-2 flex items-center justify-between">
        <h1 className="text-xl font-bold">{title}</h1>
        <Button onClick={onCreate} disabled={!mediaUid || optionsLoading}>
          <Plus />
          {createLabel}
        </Button>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className={cn('w-40', isFixedMode && 'pointer-events-none opacity-50')}>
          <DatePicker
            value={pubDate}
            disabled={isFixedMode}
            onChange={(v) => onNavigate({ pubDate: v, page: 1 })}
            placeholder="게재일"
          />
        </div>
        <Input
          type="number"
          min={1}
          placeholder="면"
          disabled={isFixedMode}
          value={pageNumber ?? ''}
          onChange={(e) => {
            const v = e.target.value;
            onNavigate({ pageNumber: v ? Number(v) : undefined, page: 1 });
          }}
          className="w-20"
        />
        <Select
          value={editionUid ?? ''}
          onValueChange={(v) => onNavigate({ editionUid: v || undefined, page: 1 })}
          disabled={isFixedMode}
        >
          <SelectTrigger className="w-24" disabled={isFixedMode}>
            <SelectValue placeholder="판">
              {editionUid ? (editions.find((e) => e.uid === editionUid)?.name ?? '판') : '판'}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">전체</SelectItem>
            {editions.map((edition) => (
              <SelectItem key={edition.uid} value={edition.uid}>
                {edition.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={sectionUid ?? ''}
          onValueChange={(v) => onNavigate({ sectionUid: v || undefined, page: 1 })}
          disabled={isFixedMode}
        >
          <SelectTrigger className="w-24" disabled={isFixedMode}>
            <SelectValue placeholder="섹션">
              {sectionUid ? (sections.find((s) => s.uid === sectionUid)?.name ?? '섹션') : '섹션'}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">전체</SelectItem>
            {sections.map((section) => (
              <SelectItem key={section.uid} value={section.uid}>
                {section.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {mediaType === 'image' && (
          <Select
            value={imageType ?? ''}
            onValueChange={(v) =>
              onNavigate({
                imageType: (v || undefined) as 'CUT' | 'IMAGE' | 'GRAPHIC' | undefined,
                page: 1,
              })
            }
          >
            <SelectTrigger className="w-24">
              <SelectValue placeholder="구분">
                {imageType
                  ? (IMAGE_TYPE_OPTIONS.find((item) => item.value === imageType)?.label ?? '구분')
                  : '구분'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">전체</SelectItem>
              {IMAGE_TYPE_OPTIONS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {mediaType === 'ad' && (
          <Select
            value={regionUid ?? ''}
            onValueChange={(v) => onNavigate({ regionUid: v || undefined, page: 1 })}
            disabled={isFixedMode}
          >
            <SelectTrigger className="w-24" disabled={isFixedMode}>
              <SelectValue placeholder="광고지역">
                {regionUid
                  ? (regions.find((r) => r.uid === regionUid)?.name ?? '광고지역')
                  : '광고지역'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">전체</SelectItem>
              {regions.map((region) => (
                <SelectItem key={region.uid} value={region.uid}>
                  {region.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Input
          placeholder="제목으로 검색..."
          value={inputValue}
          onChange={(event) => onInputChange(event.target.value)}
          className="max-w-[200px]"
        />
        <Tabs value={isFixed} onValueChange={(v) => onToggleFixed(v as 'unfixed' | 'fixed')}>
          <TabsList>
            <TabsTrigger value="unfixed">비고정</TabsTrigger>
            <TabsTrigger value="fixed">고정</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="flex shrink-0 items-center justify-between border-t pt-2">
        <span className="text-sm text-muted-foreground">
          총 {total}건 | {page}/{pageCount}페이지
        </span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => navigateToPage(page - 1)}>
            이전
          </Button>
          <Button variant="outline" size="sm" disabled={page >= pageCount} onClick={() => navigateToPage(page + 1)}>
            다음
          </Button>
        </div>
      </div>
    </>
  );
};
