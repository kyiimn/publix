/**
 * 업체 표시 단위에 맞는 단축키 증감량을 EditManager에 주입한다.
 *
 * 엔진 단축키(Ctrl+Shift+,/. 등)는 `EditManager.shortcutSteps`를 읽어
 * per-run 상대 증감을 수행한다. 이 훅은 `useUnits()`의 업체 단위 설정에서
 * 스텝을 계산해 주입한다 — 단축키 1회가 표시값 1만큼 움직인다.
 * 단위 설정이 reload로 바뀌면 effect가 자동 재주입한다.
 */
import * as React from 'react';
import type { EditManager } from 'layout-element/react';
import { type CompanyUnitConfig, getShortcutMetricSteps } from '../lib/units';

export const useShortcutMetricSteps = (
  editManager: EditManager | null,
  units: CompanyUnitConfig,
): void => {
  React.useEffect(() => {
    if (!editManager) return;
    editManager.shortcutSteps = getShortcutMetricSteps(units);
  }, [editManager, units]);
};