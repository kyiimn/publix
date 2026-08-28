import * as React from 'react';
import { z } from 'zod';
import type { PrinterInfoResponse, PrinterDriverResponse, CheckPrinterConnectionResponse } from '@paper-gen/dto';
import { NetworkPrinterType } from '@paper-gen/dto';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogClose,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PlugZap } from 'lucide-react';

const PORT_MIN = 1;
const PORT_MAX = 65535;

/** type Select 옵션 (NetworkPrinterType enum 값 + 한글 라벨) */
const PRINTER_TYPE_ITEMS = [
  { value: NetworkPrinterType.JET_DIRECT, label: 'JetDirect' },
  { value: NetworkPrinterType.IPP, label: 'IPP' },
  { value: NetworkPrinterType.LPD, label: 'LPD' },
] as const;

/** 구분(프로토콜)별 표준 포트 기본값. */
const DEFAULT_PORT_BY_TYPE: Record<NetworkPrinterType, number> = {
  [NetworkPrinterType.JET_DIRECT]: 9100,
  [NetworkPrinterType.IPP]: 631,
  [NetworkPrinterType.LPD]: 515,
};

const printerInfoFormSchema = z.object({
  mediaUid: z.string().min(1, '매체를 선택하세요'),
  printerDriverUid: z.string().min(1, '드라이버를 선택하세요'),
  name: z.string().min(1, '프린터명을 입력하세요').max(128),
  ip: z.string().min(1, 'IP를 입력하세요').ipv4('올바른 IPv4 형식이 아닙니다'),
  port: z.coerce.number().int().min(PORT_MIN, '포트는 1 이상이어야 합니다').max(PORT_MAX, '포트는 65535 이하여야 합니다'),
  type: z.enum([NetworkPrinterType.JET_DIRECT, NetworkPrinterType.IPP, NetworkPrinterType.LPD]),
  queueName: z.string().max(128).optional(),
  sort: z.coerce.number().int(),
  isUse: z.boolean(),
}).refine(
  (data) => data.type !== NetworkPrinterType.LPD || (data.queueName !== undefined && data.queueName.length > 0),
  {
    message: 'LPD에서는 원격 큐명이 필수입니다',
    path: ['queueName'],
  },
);

export type PrinterInfoFormData = z.infer<typeof printerInfoFormSchema>;

interface PrinterInfoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  printerInfo?: PrinterInfoResponse | undefined;
  /** 생성 시 기본으로 선택될 매체 uid (사이드바 mediaUid 필터) */
  defaultMediaUid?: string;
  onLoadData: (uid: string) => Promise<PrinterInfoResponse>;
  onLoadMediaList: () => Promise<{ uid: string; name: string }[]>;
  onLoadDriverList: () => Promise<PrinterDriverResponse[]>;
  /** 구분/type/ip/port로 프린터 접속을 확인한다 (서버 TCP 커넥트 테스트) */
  onCheckConnection: (data: { type: NetworkPrinterType; ip: string; port: number }) => Promise<CheckPrinterConnectionResponse>;
  onSubmit: (data: PrinterInfoFormData, isEdit: boolean, uid?: string) => Promise<void>;
  onDelete: (uid: string) => Promise<void>;
}

/**
 * Dialog for creating and editing printer info (교정프린터).
 * mediaUid and printerDriverUid are only editable at create time (both are FKs).
 * name is editable in both modes — it is part of the (mediaUid, name) unique key,
 * but mediaUid is fixed at edit time, so duplicates are rejected by the server (422).
 *
 * @param props - {@link PrinterInfoDialogProps}
 * @returns The rendered dialog component.
 *
 * @example
 * ```tsx
 * <PrinterInfoDialog
 *   open={dialogOpen}
 *   onOpenChange={setDialogOpen}
 *   onSaved={refreshData}
 *   printerInfo={editItem}
 *   onLoadData={(uid) => fetchApi(`/admin/printer-info/${uid}`)}
 *   onLoadMediaList={async () => (await fetchApi('/admin/media')).items}
 *   onLoadDriverList={async () => (await fetchApi('/code/printer-driver')).items}
 *   onSubmit={async (data, isEdit, uid) => { ... }}
 *   onDelete={async (uid) => { await fetchApi(`/admin/printer-info/${uid}`, { method: 'DELETE' }); }}
 * />
 * ```
 */
export function PrinterInfoDialog({
  open,
  onOpenChange,
  onSaved,
  printerInfo,
  defaultMediaUid,
  onLoadData,
  onLoadMediaList,
  onLoadDriverList,
  onCheckConnection,
  onSubmit,
  onDelete,
}: PrinterInfoDialogProps): React.ReactElement {
  const isEdit = printerInfo !== undefined;

  const [form, setForm] = React.useState<PrinterInfoFormData>({
    mediaUid: '',
    printerDriverUid: '',
    name: '',
    ip: '',
    port: 9100,
    type: NetworkPrinterType.JET_DIRECT,
    queueName: '',
    sort: 0,
    isUse: true,
  });
  const [medias, setMedias] = React.useState<{ uid: string; name: string }[]>([]);
  const [drivers, setDrivers] = React.useState<PrinterDriverResponse[]>([]);
  /** 드라이버 Select 필터용 제조사 (UI 전용 — API 전송 필드 아님) */
  const [manufacturer, setManufacturer] = React.useState<string>('');
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  const [checkResult, setCheckResult] = React.useState<CheckPrinterConnectionResponse | null>(null);

  const manufacturers = React.useMemo(
    () => [...new Set(drivers.map((d) => d.manufacturer))].sort(),
    [drivers],
  );
  const filteredDrivers = React.useMemo(
    () => (manufacturer ? drivers.filter((d) => d.manufacturer === manufacturer) : drivers),
    [drivers, manufacturer],
  );

  React.useEffect(() => {
    if (!open) return;
    void (async () => {
      try {
        const [mediaList, driverList] = await Promise.all([onLoadMediaList(), onLoadDriverList()]);
        setMedias(mediaList);
        setDrivers(driverList);
      } catch {
        setMedias([]);
        setDrivers([]);
      }
    })();
  }, [open, onLoadMediaList, onLoadDriverList]);

  React.useEffect(() => {
    if (!open) return;
    if (printerInfo) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(printerInfo.uid);
          setForm({
            mediaUid: fresh.mediaUid,
            printerDriverUid: fresh.printerDriverUid,
            name: fresh.name,
            ip: fresh.ip,
            port: fresh.port,
            type: fresh.type,
            queueName: fresh.queueName ?? '',
            sort: fresh.sort,
            isUse: fresh.isUse,
          });
          setManufacturer(fresh.driverManufacturer ?? '');
        } catch (err) {
          const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
          setError(message);
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm({
        mediaUid: defaultMediaUid ?? '',
        printerDriverUid: '',
        name: '',
        ip: '',
        port: 9100,
        type: NetworkPrinterType.JET_DIRECT,
        queueName: '',
        sort: 0,
        isUse: true,
      });
      setManufacturer('');
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
    setChecking(false);
    setCheckResult(null);
  }, [open, printerInfo, onLoadData, defaultMediaUid]);

  /**
   * 접속확인 버튼 핸들러. ip/port 형식을 먼저 검증한 뒤 서버에 TCP 커넥트 테스트를 요청한다.
   * 결과는 버튼 옆에 인라인으로 표시된다.
   */
  const handleCheckConnection = React.useCallback(async () => {
    const portNum = Number(form.port);
    const ipv4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
    if (!ipv4.test(form.ip)) {
      setCheckResult({ reachable: false, message: 'IP 형식을 확인하세요' });
      return;
    }
    if (!Number.isInteger(portNum) || portNum < PORT_MIN || portNum > PORT_MAX) {
      setCheckResult({ reachable: false, message: '포트 범위를 확인하세요' });
      return;
    }
    setChecking(true);
    setCheckResult(null);
    try {
      const result = await onCheckConnection({ type: form.type, ip: form.ip, port: portNum });
      setCheckResult(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
      setCheckResult({ reachable: false, message });
    } finally {
      setChecking(false);
    }
  }, [form.type, form.ip, form.port, onCheckConnection]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = printerInfoFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(result.data, isEdit, printerInfo?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, printerInfo, onSaved, onOpenChange, onSubmit],
  );

  const handleDelete = React.useCallback(async () => {
    if (!printerInfo) return;

    setSubmitting(true);
    try {
      await onDelete(printerInfo.uid);
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [printerInfo, onOpenChange, onSaved, onDelete]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-lg" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '교정프린터 수정' : '교정프린터 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '교정프린터 정보를 수정합니다.' : '새로운 교정프린터를 생성합니다.'}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">불러오는 중...</div>
          ) : (
            <form id="printer-info-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2 max-h-[70vh] overflow-y-auto">
              {isEdit && printerInfo && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">UID</Label>
                  <Input id="uid" value={printerInfo.uid} disabled />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="mediaUid">매체 <span className="text-destructive">*</span></Label>
                <Select
                  value={form.mediaUid}
                  onValueChange={(val) => setForm((prev) => ({ ...prev, mediaUid: val ?? '' }))}
                  disabled={isEdit}
                >
                  <SelectTrigger id="mediaUid">
                    <SelectValue placeholder="매체를 선택하세요">
                      {form.mediaUid ? (medias.find((m) => m.uid === form.mediaUid)?.name ?? '매체를 선택하세요') : '매체를 선택하세요'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {medias.map((media) => (
                      <SelectItem key={media.uid} value={media.uid}>
                        {media.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldErrors.mediaUid && (
                  <p className="text-sm text-destructive">{fieldErrors.mediaUid.join(', ')}</p>
                )}
              </div>
              <div className="grid grid-cols-8 gap-2">
                <div className="col-span-3 grid gap-2">
                  <Label htmlFor="manufacturer">제조사</Label>
                  <Select
                    value={manufacturer}
                    onValueChange={(val) => {
                      const next = val ?? '';
                      setManufacturer(next);
                      const currentDriver = drivers.find((d) => d.driver === form.printerDriverUid);
                      if (next && currentDriver && currentDriver.manufacturer !== next) {
                        setForm((prev) => ({ ...prev, printerDriverUid: '' }));
                      }
                    }}
                    disabled={isEdit}
                  >
                    <SelectTrigger id="manufacturer">
                      <SelectValue placeholder="전체 제조사">
                        {manufacturer ? manufacturer : '전체 제조사'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">전체 제조사</SelectItem>
                      {manufacturers.map((m) => (
                        <SelectItem key={m} value={m} title={m}>
                          {m}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="col-span-5 grid gap-2">
                  <Label htmlFor="printerDriverUid">프린터 드라이버 <span className="text-destructive">*</span></Label>
                  <Select
                    value={form.printerDriverUid}
                    onValueChange={(val) => setForm((prev) => ({ ...prev, printerDriverUid: val ?? '' }))}
                    disabled={isEdit}
                  >
                    <SelectTrigger id="printerDriverUid">
                      <SelectValue placeholder="드라이버를 선택하세요">
                        {form.printerDriverUid
                          ? (drivers.find((d) => d.driver === form.printerDriverUid)?.name ?? form.printerDriverUid)
                          : '드라이버를 선택하세요'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {filteredDrivers.map((driver) => (
                        <SelectItem key={driver.driver} value={driver.driver} title={driver.name}>
                          {driver.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldErrors.printerDriverUid && (
                    <p className="text-sm text-destructive">{fieldErrors.printerDriverUid.join(', ')}</p>
                  )}
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="name">프린터명 <span className="text-destructive">*</span></Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="프린터명을 입력하세요"
                />
                {fieldErrors.name && (
                  <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="type">구분 <span className="text-destructive">*</span></Label>
                <Select
                  value={form.type}
                  onValueChange={(val) => {
                    const next = val ?? NetworkPrinterType.JET_DIRECT;
                    setForm((prev) => ({ ...prev, type: next, port: DEFAULT_PORT_BY_TYPE[next] }));
                  }}
                >
                  <SelectTrigger id="type">
                    <SelectValue placeholder="구분을 선택하세요">
                      {PRINTER_TYPE_ITEMS.find((item) => item.value === form.type)?.label ?? '구분을 선택하세요'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {PRINTER_TYPE_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value} title={item.label}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldErrors.type && (
                  <p className="text-sm text-destructive">{fieldErrors.type.join(', ')}</p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="grid gap-2">
                  <Label htmlFor="ip">IP <span className="text-destructive">*</span></Label>
                  <Input
                    id="ip"
                    value={form.ip}
                    onChange={(e) => setForm((prev) => ({ ...prev, ip: e.target.value }))}
                    placeholder="192.168.10.24"
                  />
                  {fieldErrors.ip && (
                    <p className="text-sm text-destructive">{fieldErrors.ip.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="port">포트 <span className="text-destructive">*</span></Label>
                  <Input
                    id="port"
                    type="number"
                    value={form.port}
                    onChange={(e) => setForm((prev) => ({ ...prev, port: Number(e.target.value) || PORT_MIN }))}
                    placeholder="9100"
                  />
                  {fieldErrors.port && (
                    <p className="text-sm text-destructive">{fieldErrors.port.join(', ')}</p>
                  )}
                </div>
              </div>
              {form.type === NetworkPrinterType.LPD && (
                <div className="grid gap-2">
                  <Label htmlFor="queueName">원격 큐명 <span className="text-destructive">*</span></Label>
                  <Input
                    id="queueName"
                    value={form.queueName ?? ''}
                    onChange={(e) => setForm((prev) => ({ ...prev, queueName: e.target.value }))}
                    placeholder="PASSTHRU"
                  />
                  {fieldErrors.queueName && (
                    <p className="text-sm text-destructive">{fieldErrors.queueName.join(', ')}</p>
                  )}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <div className="grid gap-2">
                  <Label htmlFor="sort">정렬</Label>
                  <Input
                    id="sort"
                    type="number"
                    value={form.sort}
                    onChange={(e) => setForm((prev) => ({ ...prev, sort: Number(e.target.value) || 0 }))}
                  />
                </div>
                <div className="flex items-center gap-2 pt-6">
                  <Checkbox
                    id="isUse"
                    checked={form.isUse}
                    onCheckedChange={(checked) => setForm((prev) => ({ ...prev, isUse: checked === true }))}
                  />
                  <Label htmlFor="isUse">사용</Label>
                </div>
              </div>
            </form>
          )}
          {checkResult && (
            <div className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm ${checkResult.reachable ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'border-destructive/50 bg-destructive/10 text-destructive'}`}>
              {checkResult.reachable
                ? `연결 성공${checkResult.latencyMs !== undefined ? ` (${checkResult.latencyMs}ms)` : ''}`
                : (checkResult.message ?? '연결에 실패했습니다')}
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => { void handleCheckConnection(); }}
              disabled={checking || submitting}
              className="mr-auto"
            >
              <PlugZap />
              {checking ? '확인 중...' : '접속확인'}
            </Button>
            {isEdit && (
              <Button type="button" variant="destructive" onClick={() => setDeleteAlertOpen(true)} disabled={submitting}>
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="printer-info-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && printerInfo && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>교정프린터 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{printerInfo.name}&quot; 교정프린터를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>취소</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={handleDelete} disabled={submitting}>
                {submitting ? '삭제 중...' : '삭제'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}