import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import { z } from 'zod';
import { columns } from '@/components/week-plan/columns';
import { WeekPlanDialog, type WeekPlanFormData } from '@/components/week-plan/week-plan-dialog';
import { WeekPlanCopyDialog } from '@/components/week-plan/week-plan-copy-dialog';
import type {
  WeekPlanResponse,
  WeekPlanListResponse,
  WeekPlanCopyResponse,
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
import { Plus, Copy } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';

const DAY_TABS: { value: DayValue; label: string }[] = [
  { value: '0', label: '일' },
  { value: '1', label: '월' },
  { value: '2', label: '화' },
  { value: '3', label: '수' },
  { value: '4', label: '목' },
  { value: '5', label: '금' },
  { value: '6', label: '토' },
];

const DAY_VALUES = ['0', '1', '2', '3', '4', '5', '6'] as const;
type DayValue = typeof DAY_VALUES[number];

const weekPlanSearchSchema = z.object({
  day: z.enum(DAY_VALUES).default('1').catch('1'),
});

export const Route = createFileRoute('/planner/weekly/')({
  validateSearch: weekPlanSearchSchema,
  component: WeeklyPage,
});

function WeeklyPage(): React.ReactElement {
  useSaveRouteSearch();
  const { day } = Route.useSearch();
  const { mediaUid } = useWorkspace();
  const navigate = useNavigate();

  const [data, setData] = React.useState<WeekPlanListResponse>({ items: [], total: 0 });
  const [error, setError] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editItem, setEditItem] = React.useState<WeekPlanResponse | undefined>(undefined);
  const [copyDialogOpen, setCopyDialogOpen] = React.useState(false);

  const dayApiParam = Number(day);

  const refreshData = React.useCallback(async (): Promise<void> => {
    try {
      setError(null);
      const qs = buildQueryString({
        day: dayApiParam,
        ...(mediaUid ? { mediaUid } : {}),
      });
      const result = await fetchApi<WeekPlanListResponse>(`/planner/week-plan${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `주간계획 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '주간계획 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [dayApiParam, mediaUid]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const handleDayChange = React.useCallback((value: DayValue) => {
    void navigate({ to: '/planner/weekly', search: { day: value } });
  }, [navigate]);

  /**
   * Build the request body from form data.
   *
   * For **create** (no `existing`), optional Uid fields are **omitted** when unset
   * because `createWeekPlanSchema` uses `z.string().uuid().optional()` which
   * accepts `undefined` (missing key) but rejects `null`.
   *
   * For **update** (PATCH), `null` is explicitly sent to clear a field because
   * `updateWeekPlanSchema` uses `z.string().uuid().nullable()`.
   *
   * @param formData - Validated form data from `weekPlanFormSchema`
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
  const buildBody = React.useCallback((formData: WeekPlanFormData, existing?: WeekPlanResponse) => {
    const body: Record<string, unknown> = {
      mediaUid: formData.mediaUid,
      day: formData.day,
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

  const { onRowContextMenu: handleRowContextMenu, items: contextMenuItems, deleteConfirmDialog } = useCrudRowMenu<WeekPlanResponse>({
    subject: '주간계획',
    onEdit: (item) => { setEditItem(item); setDialogOpen(true); },
    onDelete: async (item) => {
      await fetchApi(`/planner/weekly-plan/${item.uid}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">주간계획 관리</h1>
      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <RowContextMenu<WeekPlanResponse>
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
                <Tabs value={day} onValueChange={(value) => handleDayChange(value as DayValue)}>
                  <TabsList>
                    {DAY_TABS.map((tab) => (
                      <TabsTrigger key={tab.value} value={tab.value}>{tab.label}</TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>
                <Button className="ml-auto" onClick={() => { setEditItem(undefined); setDialogOpen(true); }}>
                  <Plus />
                  지면 추가
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setCopyDialogOpen(true)}
                  disabled={!mediaUid || data.items.length === 0}
                >
                  <Copy className="h-4 w-4" />
                  복사
                </Button>
              </div>
            )}
          />
        )}
      </RowContextMenu>
      {deleteConfirmDialog}
      <WeekPlanDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        weekPlan={editItem}
        mediaUid={mediaUid || undefined}
        defaultDay={dayApiParam}
        onLoadData={async (uid) => {
          const result = await fetchApi<WeekPlanResponse>(`/planner/week-plan/${uid}`);
          if (!result) throw new Error('주간계획 항목을 불러올 수 없습니다.');
          return result;
        }}
        onSubmit={async (formData, isEdit, uid) => {
          const existing = isEdit ? editItem : undefined;
          const body = buildBody(formData, existing);
          if (isEdit && uid) {
            const { mediaUid: _mediaUid, day: _day, sectionUid: _sectionUid, regionUid: _regionUid, ...patchBody } = body;
            await fetchApi<WeekPlanResponse>(`/planner/week-plan/${uid}`, {
              method: 'PATCH',
              body: JSON.stringify(patchBody),
            });
          } else {
            await fetchApi<WeekPlanResponse>('/planner/week-plan', {
              method: 'POST',
              body: JSON.stringify(body),
            });
          }
        }}
        onDelete={async (uid) => {
          await fetchApi(`/planner/week-plan/${uid}`, { method: 'DELETE' });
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
      <WeekPlanCopyDialog
        open={copyDialogOpen}
        onOpenChange={setCopyDialogOpen}
        onCopied={(targetDay) => {
          void navigate({ to: '/planner/weekly', search: { day: String(targetDay) as DayValue } });
        }}
        currentDay={dayApiParam}
        onCopy={async (sourceDay, targetDay) => {
          if (!mediaUid) throw new Error('매체를 선택하세요.');
          const result = await fetchApi<WeekPlanCopyResponse>('/planner/week-plan/copy', {
            method: 'POST',
            body: JSON.stringify({ mediaUid, sourceDay, targetDay }),
          });
          if (!result) throw new Error('복사에 실패했습니다.');
          return result;
        }}
      />
    </div>
  );
}