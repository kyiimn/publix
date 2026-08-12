import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import { z } from 'zod';
import { columns } from '@/components/daily-plan/columns';
import { PagePlanDialog, type PagePlanFormData } from '@/components/daily-plan/daily-plan-dialog';
import { CreatePublishDialog } from '@/components/daily-plan/create-publish-dialog';
import type {
  PagePlanResponse,
  PagePlanListResponse,
  SectionListResponse,
  RegionListResponse,
  PageStructListResponse,
  PageHeaderListResponse,
  PageTemplateListResponse,
  UserListResponse,
  AdInfoListResponse,
  PageListResponse,
} from '@paper-gen/dto';
import { useWorkspace } from '@/contexts/workspace-context';
import { fetchApi, ApiError, buildQueryString } from '@/lib/api';
import { DataTable } from '@/components/data-table/data-table';
import { RowContextMenu } from '@/components/data-table/row-context-menu';
import { useCrudRowMenu } from '@/hooks/use-crud-row-menu';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Plus } from 'lucide-react';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';

/**
 * Get today's date in YYYYMMDD format.
 *
 * @returns Today's date as an 8-digit string (e.g. "20260806")
 */
const getTodayPubDate = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
};

const pagePlanSearchSchema = z.object({
  pubDate: z.string().regex(/^\d{8}$/).catch(getTodayPubDate),
});

export const Route = createFileRoute('/planner/daily/')({
  validateSearch: pagePlanSearchSchema,
  component: DailyPage,
});

function DailyPage(): React.ReactElement {
  useSaveRouteSearch();
  const { pubDate } = Route.useSearch();
  const { mediaUid, medias } = useWorkspace();
  const navigate = useNavigate();

  const [data, setData] = React.useState<PagePlanListResponse>({ items: [], total: 0 });
  const [error, setError] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editItem, setEditItem] = React.useState<PagePlanResponse | undefined>(undefined);
  const [createPublishOpen, setCreatePublishOpen] = React.useState(false);

  const currentMedia = React.useMemo(
    () => medias.find((m) => m.uid === mediaUid),
    [medias, mediaUid],
  );

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) {
      setData({ items: [], total: 0 });
      setError(null);
      return;
    }
    try {
      setError(null);
      const qs = buildQueryString({ mediaUid, pubDate });
      const result = await fetchApi<PagePlanListResponse>(`/planner/daily-plan${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.status === 404
            ? '해당 게재일의 일일계획이 생성되지 않았습니다. "일일 계획 생성" 버튼을 눌러 생성하세요.'
            : `일일계획 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '일일계획 목록을 불러올 수 없습니다.';
      setError(message);
      setData({ items: [], total: 0 });
    }
  }, [pubDate, mediaUid]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const handlePubDateChange = React.useCallback((value: string) => {
    void navigate({ to: '/planner/daily', search: { pubDate: value || getTodayPubDate() } });
  }, [navigate]);

  /**
   * Build the request body from form data.
   *
   * For **create** (no `existing`), optional Uid fields are **omitted** when unset
   * because `createPagePlanSchema` uses `z.string().uuid().optional()` which
   * accepts `undefined` (missing key) but rejects `null`.
   *
   * For **update** (PATCH), `null` is explicitly sent to clear a field because
   * `updatePagePlanSchema` uses `z.string().uuid().nullable()`.
   *
   * @param formData - Validated form data from `pagePlanFormSchema`
   * @param existing - The current server-side record (only present for edit)
   * @returns Request body suitable for POST (create) or PATCH (update)
   *
   * @example
   * // Create: pageTemplateUid selected, pageHeaderUid omitted → no null sent
   * buildBody({ ...formData, pageTemplateUid: '...' }) // { pageTemplateUid: '...' }
   *
   * @example
   * // Update: switching from header to template → null clears header
   * buildBody({ ...formData, pageTemplateUid: '...' }, existingRecord)
   * // { pageTemplateUid: '...', pageHeaderUid: null }
   */
  const buildBody = React.useCallback((formData: PagePlanFormData, existing?: PagePlanResponse) => {
    const body: Record<string, unknown> = {
      mediaUid: formData.mediaUid,
      pubDate: formData.pubDate,
      sectionUid: formData.sectionUid,
      regionUid: formData.regionUid,
      pageStructUid: formData.pageStructUid,
      pageName: formData.pageName,
      page: formData.page,
      sectionPage: formData.sectionPage,
      colorType: formData.colorType,
    };
    if (formData.adInfoUid !== undefined) {
      body.adInfoUid = formData.adInfoUid;
    } else if (existing) {
      body.adInfoUid = null;
    }
    if (formData.workerUserUid !== undefined) {
      body.workerUserUid = formData.workerUserUid;
    } else if (existing) {
      body.workerUserUid = null;
    }
    if (formData.pageHeaderUid !== undefined) {
      body.pageHeaderUid = formData.pageHeaderUid;
      if (existing) {
        body.pageTemplateUid = null;
      }
    } else if (formData.pageTemplateUid !== undefined) {
      body.pageTemplateUid = formData.pageTemplateUid;
      if (existing) {
        body.pageHeaderUid = null;
      }
    }
    return body;
  }, []);

  const { onRowContextMenu: handleRowContextMenu, items: contextMenuItems, deleteConfirmDialog } = useCrudRowMenu<PagePlanResponse>({
    subject: '일일계획',
    onEdit: (item) => { setEditItem(item); setDialogOpen(true); },
    onDelete: async (item) => {
      await fetchApi(`/planner/daily-plan/${item.uid}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">일일계획 관리</h1>
      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <RowContextMenu<PagePlanResponse>
        items={contextMenuItems}
      >
        {(onRowContextMenu) => (
          <DataTable
            columns={columns}
            data={data.items}
            hidePagination
            onRowDoubleClick={(item) => { setEditItem(item); setDialogOpen(true); }}
            onRowContextMenu={onRowContextMenu}
            toolbar={() => (
              <div className="flex items-center gap-2">
                <DatePicker
                  value={pubDate}
                  onChange={(val) => handlePubDateChange(val)}
                  placeholder="게재일을 선택하세요"
                  className="w-45"
                />
                <div className="flex-1" />
                <Button
                  variant="outline"
                  onClick={() => setCreatePublishOpen(true)}
                  disabled={!mediaUid}
                >
                  일일 계획 생성
                </Button>
                <Button
                  className="ml-auto"
                  onClick={() => { setEditItem(undefined); setDialogOpen(true); }}
                  disabled={!mediaUid}
                >
                  <Plus />
                  지면 추가
                </Button>
              </div>
            )}
          />
        )}
      </RowContextMenu>
      {deleteConfirmDialog}
      <PagePlanDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        pagePlan={editItem}
        mediaUid={mediaUid || undefined}
        defaultPubDate={pubDate}
        onLoadData={async (uid) => {
          const result = await fetchApi<PagePlanResponse>(`/planner/daily-plan/${uid}`);
          if (!result) throw new Error('일일계획 항목을 불러올 수 없습니다.');
          return result;
        }}
        onSubmit={async (formData, isEdit, uid) => {
          const existing = isEdit ? editItem : undefined;
          const body = buildBody(formData, existing);
          if (isEdit && uid) {
            const { mediaUid: _mediaUid, pubDate: _pubDate, sectionUid: _sectionUid, regionUid: _regionUid, page: _page, sectionPage: _sectionPage, pageStructUid: _pageStructUid, ...patchBody } = body;
            await fetchApi<PagePlanResponse>(`/planner/daily-plan/${uid}`, {
              method: 'PATCH',
              body: JSON.stringify(patchBody),
            });
          } else {
            await fetchApi<PagePlanResponse>('/planner/daily-plan', {
              method: 'POST',
              body: JSON.stringify(body),
            });
          }
        }}
        onDelete={async (uid) => {
          await fetchApi(`/planner/daily-plan/${uid}`, { method: 'DELETE' });
        }}
        onLoadSections={async () => {
          if (!mediaUid) return [];
          const result = await fetchApi<SectionListResponse>(`/code/section${buildQueryString({ mediaUid })}`);
          return result?.items ?? [];
        }}
        onLoadRegions={async () => {
          if (!mediaUid) return [];
          const result = await fetchApi<RegionListResponse>(`/code/region${buildQueryString({ mediaUid })}`);
          return result?.items ?? [];
        }}
        onLoadPageStructs={async () => {
          if (!mediaUid) return [];
          const result = await fetchApi<PageStructListResponse>(`/code/page-struct${buildQueryString({ mediaUid })}`);
          return result?.items ?? [];
        }}
        onLoadPageHeaders={async () => {
          if (!mediaUid) return [];
          const result = await fetchApi<PageHeaderListResponse>(`/planner/page-header${buildQueryString({ mediaUid })}`);
          return result?.items ?? [];
        }}
        onLoadPageTemplates={async () => {
          if (!mediaUid) return [];
          const result = await fetchApi<PageTemplateListResponse>(`/planner/page-template${buildQueryString({ mediaUid })}`);
          return result?.items ?? [];
        }}
        onLoadWorkers={async () => {
          const result = await fetchApi<UserListResponse>('/code/user');
          return result?.items ?? [];
        }}
        onLoadAdInfos={async () => {
          if (!mediaUid) return [];
          const result = await fetchApi<AdInfoListResponse>(`/code/ad-info${buildQueryString({ mediaUid })}`);
          return result?.items ?? [];
        }}
        onLoadPageNames={async () => {
          if (!mediaUid) return [];
          const result = await fetchApi<PageListResponse>(`/planner/page${buildQueryString({ mediaUid })}`);
          return result?.items.map((p) => p.name) ?? [];
        }}
      />
      <CreatePublishDialog
        open={createPublishOpen}
        onOpenChange={setCreatePublishOpen}
        onCreated={async (pubDate) => {
          handlePubDateChange(pubDate);
        }}
        media={currentMedia}
      />
    </div>
  );
}
