import * as React from 'react';
import type { SectionLayoutMode } from '../../text-style';

export type FrameSectionLayout = SectionLayoutMode;

export type FrameSectionCommonProps = {
  disabled?: boolean;
  allowUnset?: boolean;
  layout?: FrameSectionLayout;
  idPrefix?: string;
};

/**
 * 4면/4모서리 일괄 편집 링크 상태를 관리한다.
 * 외부 값이 균일 상태에서 비균일 상태로 바뀌면 자동으로 링크를 해제한다.
 */
export const useUniformLink = (
  isUniform: boolean,
): [boolean, React.Dispatch<React.SetStateAction<boolean>>] => {
  const [linked, setLinked] = React.useState<boolean>(isUniform);
  const prevUniformRef = React.useRef<boolean>(isUniform);

  React.useEffect(() => {
    if (prevUniformRef.current !== isUniform) {
      prevUniformRef.current = isUniform;
      if (!isUniform) {
        setLinked(false);
      }
    }
  }, [isUniform]);

  return [linked, setLinked];
};

/**
 * `UnitInput`의 `onChange`를 `number | null` 핸들러로 변환한다.
 */
export const nullableUnitChange = (
  handler: (value: number | null) => void,
): React.ChangeEventHandler<HTMLInputElement> => (e) => {
  const raw = e.target.value;
  if (raw === '' || raw === undefined || raw === null) {
    handler(null);
  } else {
    const parsed = Number(raw);
    handler(Number.isFinite(parsed) ? parsed : null);
  }
};
