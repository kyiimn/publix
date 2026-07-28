import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import { z } from 'zod';
import { columns } from '@/components/daily-plan/columns';
import { DailyPlanDialog, type DailyPlanFormData } from '@/components/daily-plan/daily-plan-dialog';
import { CreatePublishDialog } from '@/components/daily-plan/create-publish-dialog';
import type {
  DailyPlanResponse,
  DailyPlanListResponse,
  PublishResponse,
  PublishListResponse,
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
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Plus } from 'lucide-react';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';

const dailyPlanSearchSchema = z.object({
  pubDate: z.string().regex(/^\d{8}$/).optional().catch(undefined),
});

export const Route = createFileRoute('/planner/daily/')({
  validateSearch: dailyPlanSearchSchema,
  component: DailyPage,
});

function DailyPage(): React.ReactElement {
  useSaveRouteSearch();
  const { pubDate } = Route.useSearch();
  const { mediaUid, medias } = useWorkspace();
  const navigate = useNavigate();

  const [data, setData] = React.useState<DailyPlanListResponse>({ items: [], total: 0 });
  const [publishes, setPublishes] = React.useState<PublishResponse[]>([]);
  const [publishesLoaded, setPublishesLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editItem, setEditItem] = React.useState<DailyPlanResponse | undefined>(undefined);
  const [createPublishOpen, setCreatePublishOpen] = React.useState(false);

  const currentMedia = React.useMemo(
    () => medias.find((m) => m.uid === mediaUid),
    [medias, mediaUid],
  );

  const currentPublish = React.useMemo(
    () => (pubDate ? publishes.find((p) => p.pubDate === pubDate) : undefined),
    [pubDate, publishes],
  );
  const publishUid = currentPublish?.uid;

  const refreshPublishes = React.useCallback(async (): Promise<void> => {
    try {
      const qs = buildQueryString({ ...(mediaUid ? { mediaUid } : {}) });
      const result = await fetchApi<PublishListResponse>(`/planner/publish${qs}`);
      if (result) {
        setPublishes(result.items);
      }
    } catch {
      // Silently ignore — publish list will be empty
    } finally {
      setPublishesLoaded(true);
    }
  }, [mediaUid]);

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!pubDate) {
      setData({ items: [], total: 0 });
      setError(null);
      return;
    }
    if (!publishUid) {
      setData({ items: [], total: 0 });
      if (publishesLoaded) {
        setError('해당 게재일의 일일계획이 생성되지 않았습니다. "일일 계획 생성" 버튼을 눌러 생성하세요.');
      }
      return;
    }
    try {
      setError(null);
      const qs = buildQueryString({
        publishUid,
        ...(mediaUid ? { mediaUid } : {}),
      });
      const result = await fetchApi<DailyPlanListResponse>(`/planner/daily-plan${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `일일계획 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '일일계획 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [pubDate, publishUid, mediaUid, publishesLoaded]);

  React.useEffect(() => {
    void refreshPublishes();
  }, [refreshPublishes]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const handlePubDateChange = React.useCallback((value: string) => {
    void navigate({ to: '/planner/daily', search: { pubDate: value || undefined } });
  }, [navigate]);

  /**
   * Build the request body from form data.
   *
   * For **create** (no `existing`), optional Uid fields are **omitted** when unset
   * because `createDailyPlanSchema` uses `z.string().uuid().optional()` which
   * accepts `undefined` (missing key) but rejects `null`.
   *
   * For **update** (PATCH), `null` is explicitly sent to clear a field because
   * `updateDailyPlanSchema` uses `z.string().uuid().nullable()`.
   *
   * @param formData - Validated form data from `dailyPlanFormSchema`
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
  const buildBody = React.useCallback((formData: DailyPlanFormData, existing?: DailyPlanResponse) => {
    const body: Record<string, unknown> = {
      mediaUid: formData.mediaUid,
      publishUid: formData.publishUid,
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

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">일일계획 관리</h1>
      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <DataTable
        columns={columns}
        data={data.items}
        hidePagination
        onRowDoubleClick={(item) => { setEditItem(item); setDialogOpen(true); }}
        toolbar={() => (
          <div className="flex items-center gap-2">
            <DatePicker
              value={pubDate ?? ''}
              onChange={(val) => handlePubDateChange(val)}
              placeholder="게재일을 선택하세요"
              className="w-[180px]"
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
              disabled={!publishUid}
            >
              <Plus />
              지면 추가
            </Button>
          </div>
        )}
      />
      <DailyPlanDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        dailyPlan={editItem}
        mediaUid={mediaUid || undefined}
        defaultPublishUid={publishUid}
        onLoadData={async (uid) => {
          const result = await fetchApi<DailyPlanResponse>(`/planner/daily-plan/${uid}`);
          if (!result) throw new Error('일일계획 항목을 불러올 수 없습니다.');
          return result;
        }}
        onSubmit={async (formData, isEdit, uid) => {
          const existing = isEdit ? editItem : undefined;
          const body = buildBody(formData, existing);
          if (isEdit && uid) {
            const { mediaUid: _mediaUid, publishUid: _publishUid, sectionUid: _sectionUid, regionUid: _regionUid, page: _page, sectionPage: _sectionPage, pageStructUid: _pageStructUid, ...patchBody } = body;
            await fetchApi<DailyPlanResponse>(`/planner/daily-plan/${uid}`, {
              method: 'PATCH',
              body: JSON.stringify(patchBody),
            });
          } else {
            await fetchApi<DailyPlanResponse>('/planner/daily-plan', {
              method: 'POST',
              body: JSON.stringify(body),
            });
          }
        }}
        onDelete={async (uid) => {
          await fetchApi(`/planner/daily-plan/${uid}`, { method: 'DELETE' });
        }}
        onLoadPublishes={async () => {
          if (!mediaUid) return [];
          const result = await fetchApi<PublishListResponse>(`/planner/publish${buildQueryString({ mediaUid })}`);
          return result?.items ?? [];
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
          await refreshPublishes();
          handlePubDateChange(pubDate);
        }}
        media={currentMedia}
      />
    </div>
  );
}
