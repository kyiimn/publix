export type KoreanPublicHoliday = {
  name: string;
  month: number;
  day: number;
  isLunar: boolean;
  substituteHoliday: boolean;
  dayOffset?: number;
};

export const KOREAN_PUBLIC_HOLIDAYS: readonly KoreanPublicHoliday[] = [
  { name: "신정", month: 1, day: 1, isLunar: false, substituteHoliday: true },
  { name: "삼일절", month: 3, day: 1, isLunar: false, substituteHoliday: true },
  { name: "어린이날", month: 5, day: 5, isLunar: false, substituteHoliday: true },
  { name: "현충일", month: 6, day: 6, isLunar: false, substituteHoliday: false },
  { name: "광복절", month: 8, day: 15, isLunar: false, substituteHoliday: true },
  { name: "개천절", month: 10, day: 3, isLunar: false, substituteHoliday: true },
  { name: "한글날", month: 10, day: 9, isLunar: false, substituteHoliday: true },
  { name: "크리스마스", month: 12, day: 25, isLunar: false, substituteHoliday: false },
  { name: "설날(전날)", month: 1, day: 1, isLunar: true, substituteHoliday: true, dayOffset: -1 },
  { name: "설날", month: 1, day: 1, isLunar: true, substituteHoliday: true },
  { name: "설날(다음날)", month: 1, day: 1, isLunar: true, substituteHoliday: true, dayOffset: 1 },
  { name: "부처님오신날", month: 4, day: 8, isLunar: true, substituteHoliday: true },
  { name: "추석(전날)", month: 8, day: 15, isLunar: true, substituteHoliday: true, dayOffset: -1 },
  { name: "추석", month: 8, day: 15, isLunar: true, substituteHoliday: true },
  { name: "추석(다음날)", month: 8, day: 15, isLunar: true, substituteHoliday: true, dayOffset: 1 },
] as const;

export type LunarConverter = (lunarYear: number, lunarMonth: number, lunarDay: number) => {
  year: number;
  month: number;
  day: number;
};

export type ResolvedPublicHoliday = {
  readonly name: string;
  readonly year: number;
  readonly month: number;
  readonly day: number;
};

const addDays = (year: number, month: number, day: number, daysToAdd: number): { year: number; month: number; day: number } => {
  const date = new Date(year, month - 1, day + daysToAdd);
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
};

const isSunday = (year: number, month: number, day: number): boolean => {
  return new Date(year, month - 1, day).getDay() === 0;
};

export const resolvePublicHolidays = (year: number, lunarConverter: LunarConverter): ResolvedPublicHoliday[] => {
  const results: ResolvedPublicHoliday[] = [];

  for (const holiday of KOREAN_PUBLIC_HOLIDAYS) {
    let resolved = holiday.isLunar
      ? lunarConverter(year, holiday.month, holiday.day)
      : { year, month: holiday.month, day: holiday.day };

    if (holiday.dayOffset !== undefined && holiday.dayOffset !== 0) {
      resolved = addDays(resolved.year, resolved.month, resolved.day, holiday.dayOffset);
    }

    results.push({ name: holiday.name, ...resolved });

    if (holiday.substituteHoliday && isSunday(resolved.year, resolved.month, resolved.day)) {
      const substitute = addDays(resolved.year, resolved.month, resolved.day, 1);
      results.push({ name: `${holiday.name}(대체휴일)`, ...substitute });
    }
  }

  return results;
};
