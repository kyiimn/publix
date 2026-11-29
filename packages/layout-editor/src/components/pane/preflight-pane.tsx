import * as React from 'react';
import { Button, cn } from '@publix/ui';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  Play,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { DocumentData, LayoutDocumentElement } from 'layout-element/react';
import { useDocumentResources } from '../../contexts';
import { useEditManagerContext } from '../../contexts/edit-manager-context';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import {
  PREFLIGHT_PROFILES,
  runPreflight,
  type PreflightIssue,
  type PreflightProfileId,
  type PreflightReport,
  type PreflightRuleCategory,
  type PreflightSeverity,
} from '../../lib/preflight';
import { useEditorFeatures } from '../features/features-context';
import type { LayoutEditorRole } from '../frame/frame-role';
import { useEditorPanelState } from '../panel/panels-state-context';

/** LayoutEditor가 PreflightPane에 주입하는 호스트 props */
export type PreflightHostProps = {
  /** 현재 포커스된 페이지 ID */
  activePageId?: string | null;
  /** 편집기 역할 */
  editorRole?: LayoutEditorRole;
  /** 이슈 클릭 시 해당 페이지 마운트·스크롤 및 프레임 선택을 수행하는 핸들러 */
  onSelectIssue?: (issue: PreflightIssue) => void;
};

export type PreflightPaneProps = PreflightHostProps & {
  /** 현재 문서 데이터 */
  pageData?: DocumentData;
};

/** `EditorMetadata.panelStates.preflight`에 저장되는 패널 UI 상태 */
export type PreflightPanelPersistedState = {
  profileId: PreflightProfileId;
  severityFilter: 'all' | PreflightSeverity;
  categoryFilter: 'all' | PreflightRuleCategory;
  autoRun: boolean;
};

const PROFILE_OPTIONS: readonly { id: PreflightProfileId; label: string }[] = [
  { id: 'newspaper', label: '신문 출력' },
  { id: 'dtp', label: '일반 DTP' },
  { id: 'web', label: '웹·디지털' },
];

const CATEGORY_OPTIONS: readonly {
  id: 'all' | PreflightRuleCategory;
  label: string;
}[] = [
  { id: 'all', label: '전체' },
  { id: 'text', label: '텍스트' },
  { id: 'image', label: '이미지·표' },
  { id: 'color', label: '색상·잉크' },
  { id: 'page-layout', label: '페이지·도련' },
  { id: 'document-reference', label: '문서·참조' },
];

const CATEGORY_BADGE_LABELS: Readonly<Record<PreflightRuleCategory, string>> = {
  text: '텍스트',
  image: '이미지·표',
  color: '색상·잉크',
  'page-layout': '페이지·도련',
  'document-reference': '문서·참조',
};

/** 자동 검사 디바운스(ms) — 마지막 편집 후 이 시간 동안 편집이 없으면 자동 시행 (전체 28규칙 재검사 비용을 고려해 3초) */
const AUTO_PREFLIGHT_DEBOUNCE_MS = 3000;

const renderSeverityIcon = (severity: PreflightSeverity): React.ReactElement => {
  if (severity === 'error') {
    return <AlertCircle className="size-3.5 shrink-0 text-destructive" />;
  }
  if (severity === 'warning') {
    return <AlertTriangle className="size-3.5 shrink-0 text-amber-500" />;
  }
  return <Info className="size-3.5 shrink-0 text-sky-500" />;
};

/**
 * 프리플라이트 실행 시각(epoch ms)을 `월/일 시:분:초`(예: `11/29 20:57:30`) 문자열로 포맷한다.
 *
 * @param timestamp - 실행 시각 (epoch ms)
 * @returns `월/일 시:분:초` 형식 문자열
 */
const formatPreflightTimestamp = (timestamp: number): string => {
  const d = new Date(timestamp);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

/**
 * 사이드바 프리플라이트(`검수`) 패널.
 *
 * - 신문 출력(`newspaper`) / 일반 DTP(`dtp`) / 웹·디지털(`web`) 프로파일 기준에 따라
 *   28종 프리플라이트 규칙을 실행하고 결과를 심각도·카테고리별로 필터링해 보여준다.
 * - 이슈 항목을 클릭하면 해당 페이지로 이동(가상화 마운트·스크롤)하고 대상 프레임을 선택한다.
 */
export const PreflightPane = ({
  pageData,
  onSelectIssue,
}: PreflightPaneProps): React.ReactElement => {
  const editManager = useEditManagerContext();
  const features = useEditorFeatures();
  const docResources = useDocumentResources();
  const { state: persistedState, setState: setPersistedState } =
    useEditorPanelState<PreflightPanelPersistedState>('preflight');

  const isNewspaperFeature = features.pages === false;

  /** 피처에 따라 노출할 프로파일 (신문 피처: newspaper만, DTP 피처: dtp·web) */
  const profileOptions = isNewspaperFeature
    ? PROFILE_OPTIONS.filter((opt) => opt.id === 'newspaper')
    : PROFILE_OPTIONS.filter((opt) => opt.id !== 'newspaper');

  const defaultProfileId: PreflightProfileId = profileOptions[0]!.id;

  const [localState, setLocalState] = React.useState<PreflightPanelPersistedState>({
    profileId: defaultProfileId,
    severityFilter: 'all',
    categoryFilter: 'all',
    autoRun: false,
  });

  const rawProfileId = persistedState?.profileId ?? localState.profileId;
  const profileId: PreflightProfileId = profileOptions.some((opt) => opt.id === rawProfileId)
    ? rawProfileId
    : defaultProfileId;
  const severityFilter: 'all' | PreflightSeverity =
    persistedState?.severityFilter ?? localState.severityFilter;
  const categoryFilter: 'all' | PreflightRuleCategory =
    persistedState?.categoryFilter ?? localState.categoryFilter;
  const autoRun = persistedState?.autoRun ?? localState.autoRun;

  const [report, setReport] = React.useState<PreflightReport | null>(null);
  const [lastInspectedData, setLastInspectedData] = React.useState<
    DocumentData | undefined
  >(undefined);
  const [selectedIssueId, setSelectedIssueId] = React.useState<string | null>(null);
  const [loadedFontNames, setLoadedFontNames] = React.useState<string[]>([]);

  React.useEffect(() => {
    let cancelled = false;
    void EditorResourceRegistry.loadFonts()
      .then((items) => {
        if (!cancelled) {
          setLoadedFontNames(items.map((item) => item.name).filter((n) => n.length > 0));
        }
      })
      .catch(() => {
        /* 로더 미등록 또는 실패 시 무시 */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const updatePanelState = React.useCallback(
    (patch: Partial<PreflightPanelPersistedState>): void => {
      const next: PreflightPanelPersistedState = {
        profileId,
        severityFilter,
        categoryFilter,
        autoRun,
        ...patch,
      };
      setLocalState(next);
      setPersistedState(next);
    },
    [setPersistedState, profileId, severityFilter, categoryFilter, autoRun],
  );

  const executePreflight = React.useCallback(
    (targetProfileId: PreflightProfileId): void => {
      if (!pageData) return;

      const host = editManager?.pageEl;
      const docElement =
        host && host.localName === 'x-layout-document'
          ? (host as LayoutDocumentElement)
          : null;
      const liveEngine = docElement?.engine ?? null;

      const mergedColors = {
        ...docResources.colors,
        ...(pageData.colors ?? {}),
      };

      const nextReport = runPreflight(pageData, {
        profileId: targetProfileId,
        liveDocumentEngine: liveEngine,
        ...(loadedFontNames.length > 0 && {
          registeredFontFamilies: loadedFontNames,
        }),
        registeredColors: mergedColors,
      });

      setReport(nextReport);
      setLastInspectedData(pageData);
    },
    [pageData, editManager, docResources.colors, loadedFontNames],
  );

  // 자동 검사 디바운스 — 최신 executePreflight/profileId를 참조로 유지해
  // 함수 식별자 변화가 디바운스 타이머를 재발화시키지 않게 한다.
  const executePreflightRef = React.useRef(executePreflight);
  const profileIdRef = React.useRef(profileId);
  React.useEffect(() => {
    executePreflightRef.current = executePreflight;
    profileIdRef.current = profileId;
  });

  React.useEffect(() => {
    if (!autoRun || !pageData) return;
    const timer = window.setTimeout(() => {
      executePreflightRef.current(profileIdRef.current);
    }, AUTO_PREFLIGHT_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [pageData, autoRun]);

  const handleProfileChange = React.useCallback(
    (nextProfileId: PreflightProfileId): void => {
      updatePanelState({ profileId: nextProfileId });
      if (report !== null && pageData) {
        executePreflight(nextProfileId);
      }
    },
    [updatePanelState, report, pageData, executePreflight],
  );

  const handleRunClick = React.useCallback((): void => {
    executePreflight(profileId);
  }, [executePreflight, profileId]);

  const handleIssueClick = React.useCallback(
    (issue: PreflightIssue): void => {
      setSelectedIssueId(issue.id);
      if (onSelectIssue) {
        onSelectIssue(issue);
        return;
      }
      const targetFrameId = issue.selectableFrameId ?? issue.frameId;
      if (targetFrameId && editManager) {
        editManager.selectLayoutExclusive(targetFrameId);
      }
    },
    [onSelectIssue, editManager],
  );

  const isStale =
    report !== null && pageData !== undefined && lastInspectedData !== pageData;

  const filteredIssues = React.useMemo((): PreflightIssue[] => {
    if (!report) return [];
    return report.issues.filter((issue) => {
      if (severityFilter !== 'all' && issue.severity !== severityFilter) {
        return false;
      }
      if (categoryFilter !== 'all' && issue.category !== categoryFilter) {
        return false;
      }
      return true;
    });
  }, [report, severityFilter, categoryFilter]);

  const activeProfileConfig = PREFLIGHT_PROFILES[profileId];

  return (
    <div
      data-testid="preflight-pane"
      className="flex h-full flex-col overflow-hidden bg-background text-xs select-none"
    >
      {/* 상단 헤더: 프로파일 선택 & 검사 실행 */}
      <div className="flex flex-col gap-2 border-b px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <ShieldCheck className="size-4 text-primary" />
            <span>프리플라이트 검수</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={autoRun ? 'default' : 'outline'}
              aria-pressed={autoRun}
              onClick={() => updatePanelState({ autoRun: !autoRun })}
              data-testid="preflight-auto-toggle"
              className="text-xs"
            >
              자동
            </Button>
            <Button
              type="button"
              size="sm"
              variant={isStale || report === null ? 'default' : 'outline'}
              onClick={handleRunClick}
              disabled={!pageData || autoRun}
              data-testid="preflight-run-button"
              className="h-7 gap-1 px-2.5 text-xs"
            >
              {report === null ? (
                <>
                  <Play className="size-3" />
                  검사 실행
                </>
              ) : (
                <>
                  <RefreshCw className="size-3" />
                  재검사
                </>
              )}
            </Button>
          </div>
        </div>

        {/* 프로파일 선택 탭 — 신문 피처는 선택지가 1개뿐이라 숨긴다 */}
        {profileOptions.length > 1 && (
          <div
            role="group"
            aria-label="프리플라이트 프로파일"
            className="grid grid-cols-2 gap-1 rounded-md bg-muted p-0.5"
          >
            {profileOptions.map((opt) => {
              const active = profileId === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`preflight-profile-${opt.id}`}
                  onClick={() => handleProfileChange(opt.id)}
                  className={cn(
                    'rounded px-2 py-1 text-[11px] font-medium transition-colors',
                    active
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}

        <p className="text-[11px] leading-tight text-muted-foreground">
          {activeProfileConfig.description}
        </p>

        {/* 검사 상태 요약 배지 */}
        {report !== null && (
          <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-2.5 py-1.5">
            <div className="flex items-center gap-1.5">
              {report.counts.error === 0 ? (
                <>
                  <CheckCircle2 className="size-3.5 text-emerald-600" />
                  <span
                    data-testid="preflight-status-summary"
                    className="font-medium text-emerald-700 dark:text-emerald-400"
                  >
                    통과 (오류 0건)
                  </span>
                </>
              ) : (
                <>
                  <AlertCircle className="size-3.5 text-destructive" />
                  <span
                    data-testid="preflight-status-summary"
                    className="font-medium text-destructive"
                  >
                    오류 {report.counts.error}건 검출
                  </span>
                </>
              )}
              <span className="text-[11px] text-muted-foreground">
                · 경고 {report.counts.warning} · 정보 {report.counts.info}
              </span>
            </div>

            {isStale && (
              <span
                data-testid="preflight-stale-badge"
                className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400"
              >
                문서 변경됨 · 재검사 필요
              </span>
            )}
          </div>
        )}
      </div>

      {/* 필터 바: 심각도 & 카테고리 */}
      {report !== null && (
        <div className="flex flex-col gap-1.5 border-b bg-muted/20 px-3 py-2">
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                { id: 'all', label: `전체 (${report.counts.total})` },
                { id: 'error', label: `오류 (${report.counts.error})` },
                { id: 'warning', label: `경고 (${report.counts.warning})` },
                { id: 'info', label: `정보 (${report.counts.info})` },
              ] as const
            ).map((sev) => {
              const active = severityFilter === sev.id;
              return (
                <button
                  key={sev.id}
                  type="button"
                  data-testid={`preflight-severity-${sev.id}`}
                  onClick={() => updatePanelState({ severityFilter: sev.id })}
                  className={cn(
                    'rounded border px-1.5 py-1 text-[11px] font-medium transition-colors',
                    active
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-transparent bg-background text-muted-foreground hover:text-foreground',
                  )}
                >
                  {sev.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-1">
            {CATEGORY_OPTIONS.map((cat) => {
              const active = categoryFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  data-testid={`preflight-category-${cat.id}`}
                  onClick={() => updatePanelState({ categoryFilter: cat.id })}
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[10px] transition-colors',
                    active
                      ? 'bg-foreground text-background font-medium'
                      : 'bg-muted text-muted-foreground hover:text-foreground',
                  )}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 결과 목록 영역 */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2">
        {report === null ? (
          <div
            data-testid="preflight-empty-initial"
            className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-muted-foreground"
          >
            <ShieldCheck className="size-8 stroke-1 opacity-50" />
            <p className="text-xs font-medium text-foreground">
              출력 전 지면 검수를 실행하세요
            </p>
          </div>
        ) : filteredIssues.length === 0 ? (
          <div
            data-testid="preflight-empty-filtered"
            className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center text-muted-foreground"
          >
            <CheckCircle2 className="size-7 stroke-1 text-emerald-500" />
            <p className="text-xs font-medium text-foreground">
              {report.counts.total === 0
                ? '검출된 문제가 없습니다'
                : '선택한 필터 조건에 해당하는 항목이 없습니다'}
            </p>
            <p className="text-[11px]">
              총 {report.evaluatedRuleCount}개 규칙 검사 완료 ({activeProfileConfig.label} 기준)
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5" data-testid="preflight-issue-list">
            {filteredIssues.map((issue) => {
              const isSelected = selectedIssueId === issue.id;
              return (
                <button
                  key={issue.id}
                  type="button"
                  data-testid={`preflight-issue-item`}
                  data-issue-id={issue.id}
                  data-rule-id={issue.ruleId}
                  onClick={() => handleIssueClick(issue)}
                  className={cn(
                    'flex w-full flex-col gap-1 rounded-md border p-2 text-left transition-colors hover:bg-accent/50',
                    isSelected
                      ? 'border-primary bg-primary/5'
                      : 'border-border bg-card',
                  )}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {renderSeverityIcon(issue.severity)}
                      <span className="truncate font-medium text-foreground">
                        {issue.title}
                      </span>
                    </div>
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      {issue.pageNumber !== null ? `${issue.pageNumber}면` : '문서'}
                    </span>
                  </div>

                  <p className="text-[11px] leading-snug text-muted-foreground">
                    {issue.message}
                  </p>

                  <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px] text-muted-foreground">
                    <span className="rounded bg-muted/60 px-1.5 py-0.2">
                      {CATEGORY_BADGE_LABELS[issue.category]}
                    </span>
                    {issue.targetLabel && (
                      <span className="truncate font-mono text-[10px]">
                        {issue.targetLabel}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 최하단: 최종 검사 시각 */}
      {report !== null && (
        <div
          data-testid="preflight-timestamp"
          className="border-t px-3 py-1.5 text-[10px] text-muted-foreground"
        >
          최종 검사 {formatPreflightTimestamp(report.timestamp)}
        </div>
      )}
    </div>
  );
};
