import * as React from 'react';
import { createLogger } from '@publix/core';

const logger = createLogger('EditorUidParamSync');

/**
 * {@link useEditorUidParamSync} 옵션.
 *
 * 지면편집(`/editor/{-$uid}`)·광고지면편집(`/ad-editor/{-$uid}`) 라우트가
 * optional path param(`uid`)과 내부 편집 상태를 동기화할 때 필요한
 * 라우트별 구현체를 전달받는다. 라우트의 `openLayout`/`closeLayout`은
 * 기존 로직(lock 획득/해제, pageData 주입)을 그대로 재사용한다.
 */
type UseEditorUidParamSyncOptions = {
  /** URL optional path param에서 읽은 지면 uid. URL에 없으면 `undefined`. */
  urlUid: string | undefined;
  /** 현재 편집 중인 지면 uid. 편집 중이 아니면 `null`. */
  editingUid: string | null;
  /**
   * 지면을 여는 라우트별 open 함수. lock 획득과 pageData 주입을 수행하며
   * 성공 시 `true`, 실패 시 `false`를 반환한다.
   *
   * @param uid - 열 지면 uid
   * @returns 성공 여부
   */
  openLayout: (uid: string) => Promise<boolean>;
  /**
   * URL이 bare 경로(`/editor`)로 전환되었을 때 현재 편집 중인 지면을 닫는 함수.
   * close API 호출, lock 해제, 편집 상태 초기화를 수행한다.
   * 편집 중이 아닐 때는 내부에서 early-return해야 한다.
   */
  closeLayout: () => Promise<void> | void;
  /**
   * URL에 지면 uid를 반영하거나 제거한다.
   * `null`을 전달하면 bare 경로로 되돌린다.
   * 라우트는 `replace: true`로 navigate해 히스토리 항목이 쌓이지 않게 한다.
   *
   * @param uid - 반영할 지면 uid, 제거 시 `null`
   */
  mirrorToUrl: (uid: string | null) => void;
  /**
   * URL 기반 open이 완료되기 전에 라우트가 unmount된 경우,
   * 이미 획득된 lock을 반납할 때 호출된다. (서버 lock 누수 방지)
   * 예: deep link로 open 중 사용자가 다른 화면으로 이동한 직후 open이 완료된 경우.
   *
   * @param uid - open이 완료된 지면 uid
   */
  onAbandonedOpen?: (uid: string) => void;
};

/**
 * {@link useEditorUidParamSync} 반환값.
 */
type UseEditorUidParamSyncResult = {
  /** URL 기반 open/close가 진행 중인지 여부. deep link 로딩 UI 표시에 사용한다. */
  isSyncing: boolean;
};

/**
 * 진행 중인 mirror navigate의 목표 uid.
 * 래핑 객체로 "pending 없음(`null`)"과 "bare 목표(`{ uid: null }`)"를 구별한다.
 */
type PendingMirror = {
  uid: string | null;
};

/**
 * 지면편집 라우트의 optional path param(`uid`)과 편집 상태(`editingUid`)를
 * 양방향으로 동기화한다. **state가 원천이고 URL은 거울(mirror) + 진입점이다.**
 *
 * 설계 원칙 — 이전 `/editor/$uid` + `index.tsx` 두 라우트 구조는 열기/닫기/전환마다
 * 라우트 컴포넌트가 교체되어 무거운 편집기가 통째로 재초기화되는 reloading 문제가
 * 있었다. 이 hook은 **컴포넌트 교체 없이 URL만 갱신**하는 것을 전제로 하며,
 * open API 호출은 라우트의 기존 이벤트 핸들러/effect에만 존재한다 (loader 미사용).
 *
 * 동기화 방향:
 *
 * 1. **state → URL (mirror)**: `editingUid`가 실제로 변화했을 때만
 *    `mirrorToUrl`로 URL을 갱신한다. 초기 마운트 시에는 아무 것도 하지 않으므로
 *    deep link URL(`/editor/<uid>`)이 그대로 유지된다. commit 이후에 실행되므로
 *    `useBlocker`가 최신 `isDirty`(false)를 보장받아 저장 직후 이동이 차단되지 않는다.
 * 2. **URL → state**: URL의 uid가 편집 상태와 어긋날 때 기존 `openLayout`으로
 *    수렴한다. deep link, 새로고침, bare 진입(닫기)을 모두 처리한다.
 *
 * 재진입 방지: open/close 진행 중(`syncBusyRef`)에는 effect 재실행을 차단하여
 * React StrictMode 이중 실행이나 연타로 open API가 중복 호출되지 않게 한다.
 *
 * mirror 진행 추적(`pendingMirrorRef`): state → URL mirror는 navigate가
 * **비동기**라 URL 반영 전에 "state=A, URL=bare" transient가 존재한다. 이
 * 불일치를 사용자 이동으로 해석하면 close→open→close 무한 루프가 발생하므로,
 * 모든 mirror 발행을 pending으로 등록하고 sync effect는 pending이 해소될
 * 때까지 transient 불일치를 무시한다.
 *
 * @param options - 라우트별 동기화 옵션
 * @returns `{ isSyncing }` — 동기화 진행 여부
 * @throws 이 hook 자체는 예외를 던지지 않는다. open/close 실패는 각 콜백 내부에서 처리된다.
 *
 * @example
 * ```tsx
 * function EditorPage(): React.ReactElement {
 *   const { uid: urlUid } = Route.useParams();
 *   const navigate = useNavigate();
 *   const syncUrl = React.useCallback((uid: string | null): void => {
 *     void navigate({ to: '/editor/{-$uid}', params: { uid: uid ?? undefined }, replace: true });
 *   }, [navigate]);
 *
 *   const { isSyncing } = useEditorUidParamSync({
 *     urlUid,
 *     editingUid,
 *     openLayout,
 *     closeLayout: handleClose,
 *     mirrorToUrl: syncUrl,
 *     onAbandonedOpen: (uid): void => { void closeLayout(uid); clearLock('editor', uid); },
 *   });
 * }
 * ```
 */
export const useEditorUidParamSync = (options: UseEditorUidParamSyncOptions): UseEditorUidParamSyncResult => {
  const { urlUid, editingUid, openLayout, closeLayout, mirrorToUrl, onAbandonedOpen } = options;

  const urlUidNorm = urlUid ?? null;
  const [isSyncing, setIsSyncing] = React.useState(false);

  /** open/close 진행 중 재진입을 차단하는 가드 (StrictMode 이중 실행, 연타 방지). */
  const syncBusyRef = React.useRef(false);
  /** open 완료 시점의 최신 URL uid. 실패 리셋 여부 판단에 사용한다. */
  const urlUidRef = React.useRef<string | null>(urlUidNorm);
  urlUidRef.current = urlUidNorm;
  /** 라우트 unmount 여부. unmount 후에는 URL 조작 없이 lock만 반납한다. */
  const unmountedRef = React.useRef(false);
  /** 진행 중인 mirror navigate 목표. URL 반영 전 transient 판별에 사용한다. */
  const pendingMirrorRef = React.useRef<PendingMirror | null>(null);

  React.useEffect((): (() => void) => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  /**
   * mirror navigate를 발행하고 pending으로 등록한다.
   * sync effect가 URL 반영 전의 transient 불일치를 우리의 mirror로 식별할 수 있게 한다.
   *
   * @param uid - URL에 반영할 지면 uid. `null`이면 bare로 되돌린다
   * @returns void — navigate는 fire-and-forget이다
   */
  const issueMirror = React.useCallback((uid: string | null): void => {
    pendingMirrorRef.current = { uid };
    mirrorToUrl(uid);
  }, [mirrorToUrl]);

  // ── state → URL mirror: editingUid가 실제로 변화했을 때만 갱신 ─────────
  // 초기 마운트(prev === 현재값)에는 실행되지 않으므로 deep link URL이 보존된다.
  const prevEditingUidRef = React.useRef<string | null>(editingUid);
  React.useEffect((): void => {
    if (prevEditingUidRef.current === editingUid) return;
    prevEditingUidRef.current = editingUid;
    issueMirror(editingUid);
  }, [editingUid, issueMirror]);

  // ── URL → state: 어긋난 uid를 open/close로 수렴 ────────────────────────
  // `isSyncing`을 deps에 포함해 open/close 완료 시점(idle 전환)에 항상
  // URL↔state 일치 여부를 재평가한다 — 진행 중에 URL이 또 바뀐 경우에도
  // 완료 직후 다음 open/close로 수렴한다.
  React.useEffect((): void => {
    // 진행 중인 mirror navigate가 있다 — URL 반영 전의 transient 불일치는
    // 사용자 이동이 아니라 우리의 mirror이므로 기다린다. 잘못 해석하면
    // open→close→open 무한 루프가 발생한다.
    const pending = pendingMirrorRef.current;
    if (pending) {
      if (urlUidNorm === pending.uid || urlUidNorm === editingUid) {
        pendingMirrorRef.current = null;
      } else {
        return;
      }
    }

    // URL과 state가 일치(둘 다 비어 있음 포함)하면 아무 것도 하지 않는다.
    // 단, open 실패 리셋이 URL 반영을 기다리며 busy를 유지한 경우 이 지점이
    // 곧 리셋 도착이므로 가드를 해제한다.
    if (urlUidNorm === editingUid) {
      syncBusyRef.current = false;
      return;
    }
    // open/close 진행 중에는 재진입하지 않는다. 완료 후 재실행에서 수렴한다.
    if (syncBusyRef.current) return;

    if (urlUidNorm === null) {
      // URL이 bare로 전환됨(사용자 메뉴에서 '지면편집' 재선택 등) → 현재 지면 닫기.
      // dirty 확인은 useBlocker가 URL 변경 전에 이미 수행했다.
      syncBusyRef.current = true;
      setIsSyncing(true);
      void (async (): Promise<void> => {
        logger.debug('closing layout from url', { prevEditingUid: editingUid });
        try {
          await closeLayout();
        } finally {
          syncBusyRef.current = false;
          setIsSyncing(false);
        }
      })();
      return;
    }

    // URL에 uid가 있고 state와 다름 → deep link / 지면 전환 → open.
    const target = urlUidNorm;
    syncBusyRef.current = true;
    setIsSyncing(true);
    void (async (): Promise<void> => {
      logger.debug('opening layout from url', { uid: target });
      let ok = false;
      try {
        ok = await openLayout(target);
      } catch (err) {
        // openLayout 계약 위반(예외 throw)도 실패로 처리한다.
        logger.warn('openLayout threw (contract violation)', { uid: target, error: err });
        ok = false;
      }
      if (unmountedRef.current) {
        // open 완료 전에 라우트를 떠났다 — 획득된 lock만 반납하고 URL은 건드리지 않는다.
        if (ok && onAbandonedOpen) onAbandonedOpen(target);
        syncBusyRef.current = false;
        setIsSyncing(false);
        return;
      }
      if (!ok && urlUidRef.current === target) {
        // 실패한 uid가 여전히 URL에 있으면 bare로 되돌린다. 두지 않으면
        // 새로고침 시 같은 실패 open이 반복된다 (locked 지면 등).
        // busy는 URL 수렴까지 유지한다 — 리셋 navigate가 반영되기 전에
        // isSyncing 전환으로 effect가 재실행되어 같은 uid를 다시 여는 것을 차단.
        issueMirror(null);
        setIsSyncing(false);
        return;
      }
      // 성공, 또는 URL이 이미 다른 uid로 이동한 실패 — busy를 풀어 다음 수렴에 양보한다.
      syncBusyRef.current = false;
      setIsSyncing(false);
    })();
  }, [urlUidNorm, editingUid, isSyncing, openLayout, closeLayout, issueMirror, onAbandonedOpen]);

  return { isSyncing };
};