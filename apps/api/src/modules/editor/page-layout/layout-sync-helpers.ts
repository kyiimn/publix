/**
 * 지면 데이터(layout document) 동기화를 위한 공용 헬퍼 함수 모음.
 *
 * `InitialLayoutBuilder`의 초기 생성 로직과 `PagePlanService.update`의
 * 헤더/광고프레임 재적용 로직이 공유하는 순수 함수들을 여기에 둔다.
 *
 * 모든 함수는 인자로 받은 배열/객체를 직접 mutate하지 않고 새로운 값을 반환한다.
 * 단 `applyTextReplacements`는 헤더 프레임에 치환을 가하는 유일한 예외로,
 * caller가 명시적으로 전달한 헤더 배열에 대해 in-place로 치환한다.
 */

/** FrameData와 그 children을 포함한 지면 데이터의 JSON 표현. */
export type LayoutDocumentData = Record<string, unknown>;

/** FrameData의 children이 될 수 있는 타입 (재귀 순회용). */
export type LayoutChild = { type: string; role?: string; children?: LayoutChild[] | unknown };

/**
 * FrameData가 주어진 role인지 판별한다.
 *
 * @param child - 검사할 프레임 (unknown)
 * @param role - 판별할 role 문자열
 * @returns child가 객체이고 role이 일치하면 true
 */
const hasRole = (child: unknown, role: string): boolean => {
  return Boolean(child && typeof child === "object" && "role" in child && (child as { role: unknown }).role === role);
};

/**
 * children 배열에서 role이 "header"인 프레임만 추출하여 반환한다.
 * 원본 배열은 변경하지 않는다.
 *
 * @param children - FrameData 배열
 * @returns role="header"인 프레임들만 모인 새 배열
 *
 * @example
 * const headers = extractHeaderFramees(page.children);
 * // headers에는 role="header" 프레임만 포함된다.
 */
export const extractHeaderFramees = (children: unknown[]): unknown[] => {
  return children.filter((child) => hasRole(child, "header"));
};

/**
 * children 배열에서 role이 "header"인 프레임를 모두 제거한 나머지를 반환한다.
 * 원본 배열은 변경하지 않는다.
 *
 * @param children - FrameData 배열
 * @returns role="header"가 제거된 새 children 배열
 *
 * @example
 * const remaining = removeHeaderFramees(page.children);
 */
export const removeHeaderFramees = (children: unknown[]): unknown[] => {
  return children.filter((child) => !hasRole(child, "header"));
};

/**
 * children 배열에서 role이 "ad"인 프레임만 추출하여 반환한다.
 * 원본 배열은 변경하지 않는다.
 *
 * @param children - FrameData 배열
 * @returns role="ad"인 프레임들만 모인 새 배열
 *
 * @example
 * const adFramees = extractAdFramees(page.children);
 */
export const extractAdFramees = (children: unknown[]): unknown[] => {
  return children.filter((child) => hasRole(child, "ad"));
};

/**
 * children 배열에서 role이 "ad"인 프레임를 모두 제거한 나머지를 반환한다.
 * 원본 배열은 변경하지 않는다.
 *
 * @param children - FrameData 배열
 * @returns role="ad"가 제거된 새 children 배열
 *
 * @example
 * const remaining = removeAdFramees(page.children);
 */
export const removeAdFramees = (children: unknown[]): unknown[] => {
  return children.filter((child) => !hasRole(child, "ad"));
};

/**
 * 헤더 프레임 내 텍스트 플레이스홀더를 실제 값으로 치환한다.
 *
 * 치환은 `content` 필드(string 또는 block 배열)에만 적용되며,
 * 중첩 children을 재귀적으로 순회한다.
 *
 * @param headerFramees - 치환을 적용할 헤더 프레임 배열 (in-place로 갱신됨)
 * @param replacements - 플레이스홀더 → 실제 값 매핑
 * @returns 치환이 적용된 헤더 프레임 배열 (headerFramees와 동일 참조)
 *
 * @example
 * const replacements = { "$PG$": "1", "$SEC$": "종합" };
 * const headers = applyTextReplacements(headers, replacements);
 */
export const applyTextReplacements = (
  headerFramees: unknown[],
  replacements: Record<string, string>,
): unknown[] => {
  const replaceInString = (s: string): string => {
    let result = s;
    for (const [key, value] of Object.entries(replacements)) {
      result = result.replaceAll(key, value);
    }
    return result;
  };

  const replaceInChildren = (child: unknown): unknown => {
    if (typeof child === "string") return replaceInString(child);
    if (Array.isArray(child)) return child.map(replaceInChildren);
    if (child && typeof child === "object") {
      const obj = child as Record<string, unknown>;
      const next: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (k === "content" && typeof v === "string") {
          next[k] = replaceInString(v);
        } else if (k === "content" && Array.isArray(v)) {
          next[k] = v.map(replaceInChildren);
        } else {
          next[k] = replaceInChildren(v);
        }
      }
      return next;
    }
    return child;
  };

  for (let i = 0; i < headerFramees.length; i += 1) {
    headerFramees[i] = replaceInChildren(headerFramees[i]);
  }
  return headerFramees;
};

/**
 * children 배열 내 모든 프레임와 그 하위 children을 재귀 순회하며
 * `lock: true`를 설정한다. 원본은 변경하지 않고 새 배열/객체를 반환한다.
 *
 * @param children - FrameData 배열
 * @returns 모든 프레임에 lock=true가 설정된 새 children 배열
 *
 * @example
 * const locked = lockAllChildren(page.children);
 */
export const lockAllChildren = (children: unknown[]): unknown[] => {
  const lockDeep = (child: unknown): unknown => {
    if (Array.isArray(child)) return child.map(lockDeep);
    if (child && typeof child === "object") {
      const obj = child as Record<string, unknown>;
      const next: Record<string, unknown> = { ...obj, lock: true };
      if (Array.isArray(obj.children)) {
        next.children = obj.children.map(lockDeep);
      }
      return next;
    }
    return child;
  };
  return children.map(lockDeep);
};

/**
 * 지면 구조 데이터에 맞춰 광고 프레임를 생성한다.
 *
 * 지면 하단을 기준으로 섹션면이 홀수면 오른쪽, 짝수면 왼쪽에 배치한다.
 * position은 absolute, role은 "ad".
 *
 * @param adWidth - 광고 너비 (mm)
 * @param adHeight - 광고 높이 (mm)
 * @param sectionPage - 섹션면 번호 (홀짝 판별)
 * @param structData - 지면 구조 데이터 (너비, 높이, 패딩)
 * @returns 광고 프레임 FrameData
 * @throws TypeError if structData.width 또는 height가 누락된 경우
 *
 * @example
 * const adFrame = buildAdFrame(80, 50, 1, { width: 350, height: 540, paddingLeft: 10, paddingRight: 10, paddingBottom: 15 });
 * // → 우하단에 80×50 광고 프레임
 */
export const buildAdFrame = (
  adWidth: number,
  adHeight: number,
  sectionPage: number,
  structData: { width: number; height: number; paddingLeft?: number; paddingRight?: number; paddingBottom?: number },
): Record<string, unknown> => {
  if (typeof structData.width !== "number" || typeof structData.height !== "number") {
    throw new TypeError("structData.width와 height는 필수입니다.");
  }

  const pageWidth = structData.width;
  const pageHeight = structData.height;
  const padLeft = structData.paddingLeft ?? 0;
  const padRight = structData.paddingRight ?? 0;
  const padBottom = structData.paddingBottom ?? 0;

  const isOdd = sectionPage % 2 === 1;
  const left = isOdd ? pageWidth - padRight - adWidth : padLeft;
  const top = pageHeight - padBottom - adHeight;

  return {
    type: "frame",
    left,
    top,
    width: adWidth,
    height: adHeight,
    position: "absolute",
    role: "ad",
    zIndex: 0,
    children: [],
  };
};