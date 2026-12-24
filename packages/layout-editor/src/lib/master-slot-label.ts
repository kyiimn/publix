/**
 * 마스터 슬롯 인덱스의 표시 접미사를 반환한다.
 * 1면은 빈 문자열, 2면은 `(왼면)`/`(오른면)`, 3면 이상은 `(1면)`/`(2면)`/`(3면)`… 형태로 표기한다.
 */
export const formatMasterSlotSuffix = (slotCount: number, slotIndex: number): string => {
  if (slotCount <= 1) return '';
  const safeIdx = slotIndex >= 0 && slotIndex < slotCount ? slotIndex : 0;
  if (slotCount === 2) return safeIdx === 1 ? ' (오른면)' : ' (왼면)';
  return ` (${safeIdx + 1}면)`;
};
