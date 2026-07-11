import { Lunar } from "lunar-javascript";

export interface LunarDate {
  year: number;
  month: number;
  day: number;
}

export const lunarToSolar = (lunarYear: number, lunarMonth: number, lunarDay: number): LunarDate => {
  const lunar = Lunar.fromYmd(lunarYear, lunarMonth, lunarDay);
  const solar = lunar.getSolar();
  return { year: solar.getYear(), month: solar.getMonth(), day: solar.getDay() };
};

export const addDays = (year: number, month: number, day: number, daysToAdd: number): LunarDate => {
  const date = new Date(year, month - 1, day + daysToAdd);
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
};

export const isSunday = (year: number, month: number, day: number): boolean => {
  return new Date(year, month - 1, day).getDay() === 0;
};

export const isSaturday = (year: number, month: number, day: number): boolean => {
  return new Date(year, month - 1, day).getDay() === 6;
};
