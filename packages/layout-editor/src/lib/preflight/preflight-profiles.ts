import type {
  PreflightProfileConfig,
  PreflightProfileId,
  PreflightThresholds,
} from './preflight-types';

/** 포인트(pt) → 밀리미터(mm) 변환 계수 (1pt = 25.4 / 72 mm) */
export const PREFLIGHT_PT_TO_MM = 25.4 / 72;

/** 밀리미터(mm) → 포인트(pt) 변환 계수 (1mm = 72 / 25.4 pt) */
export const PREFLIGHT_MM_TO_PT = 72 / 25.4;

/** 신문 윤전 인쇄 기준 프리플라이트 프로파일 */
export const NEWSPAPER_PREFLIGHT_PROFILE: PreflightProfileConfig = {
  id: 'newspaper',
  label: '신문 출력',
  description: '윤전 신문 인쇄 기준 (150 DPI, 총 잉크량 240%, 단 그리드 및 기사/광고 검사)',
  thresholds: {
    minEffectiveDpi: 150,
    criticalEffectiveDpi: 72,
    maxAspectDistortionPct: 5,
    maxImageScalePct: 200,
    maxTacPct: 240,
    richBlackMaxFontSizeMm: 12 * PREFLIGHT_PT_TO_MM,
    minFontSizeMm: 6 * PREFLIGHT_PT_TO_MM,
    minStrokeWidthMm: 0.1,
    minSafeMarginMm: 3,
    bleedEdgeProximityMm: 1.5,
    trimClipEpsilonMm: 0.05,
    columnGridSnapToleranceMm: 0.5,
  },
};

/** 상업 인쇄(책·잡지·브로셔 등 일반 DTP) 기준 프리플라이트 프로파일 */
export const DTP_PREFLIGHT_PROFILE: PreflightProfileConfig = {
  id: 'dtp',
  label: '일반 DTP',
  description: '상업 오프셋/디지털 인쇄 기준 (300 DPI, 총 잉크량 300%, 도련·안전 여백·재단 잘림 검사)',
  thresholds: {
    minEffectiveDpi: 300,
    criticalEffectiveDpi: 100,
    maxAspectDistortionPct: 5,
    maxImageScalePct: 200,
    maxTacPct: 300,
    richBlackMaxFontSizeMm: 12 * PREFLIGHT_PT_TO_MM,
    minFontSizeMm: 5 * PREFLIGHT_PT_TO_MM,
    minStrokeWidthMm: 0.25 * PREFLIGHT_PT_TO_MM,
    minSafeMarginMm: 3,
    bleedEdgeProximityMm: 1.5,
    trimClipEpsilonMm: 0.05,
    columnGridSnapToleranceMm: 0.5,
  },
};

/** 웹 / 디지털 배포 기준 프리플라이트 프로파일 */
export const WEB_PREFLIGHT_PROFILE: PreflightProfileConfig = {
  id: 'web',
  label: '웹 / 디지털',
  description: '웹 PDF 및 화면 공유 기준 (72 DPI, 텍스트 넘침·잘림·참조 무결성 검사)',
  thresholds: {
    minEffectiveDpi: 72,
    criticalEffectiveDpi: 36,
    maxAspectDistortionPct: 5,
    maxImageScalePct: 250,
    maxTacPct: 400,
    richBlackMaxFontSizeMm: 0,
    minFontSizeMm: 4 * PREFLIGHT_PT_TO_MM,
    minStrokeWidthMm: 0.02,
    minSafeMarginMm: 0,
    bleedEdgeProximityMm: 0,
    trimClipEpsilonMm: 0.05,
    columnGridSnapToleranceMm: 0.5,
  },
};

/** 등록된 기본 프로파일 맵 */
export const PREFLIGHT_PROFILES: Readonly<Record<PreflightProfileId, PreflightProfileConfig>> = {
  newspaper: NEWSPAPER_PREFLIGHT_PROFILE,
  dtp: DTP_PREFLIGHT_PROFILE,
  web: WEB_PREFLIGHT_PROFILE,
};

/**
 * 프로파일 ID에 해당하는 프리플라이트 프로파일을 반환한다.
 *
 * @param profileId - 조회할 프로파일 ID (생략 시 `'dtp'`)
 * @returns 프로파일 설정
 */
export const getPreflightProfile = (
  profileId: PreflightProfileId = 'dtp',
): PreflightProfileConfig => PREFLIGHT_PROFILES[profileId] ?? DTP_PREFLIGHT_PROFILE;

/**
 * 프로파일 기본 임계값과 호출자 오버라이드를 병합한다.
 *
 * @param profile - 기준 프로파일
 * @param overrides - 부분 임계값 오버라이드
 * @returns 확정된 임계값 객체
 */
export const resolvePreflightThresholds = (
  profile: PreflightProfileConfig,
  overrides?: Partial<PreflightThresholds>,
): PreflightThresholds => ({
  ...profile.thresholds,
  ...overrides,
});
