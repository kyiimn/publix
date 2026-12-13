import type { NoteNumberingStyle, NoteReferencePosition } from 'layout-element';

export const NOTE_NUMBERING_STYLES: readonly { value: NoteNumberingStyle; label: string }[] = [
  { value: 'arabic', label: '1, 2, 3, ...' },
  { value: 'upperRoman', label: 'I, II, III, ...' },
  { value: 'lowerRoman', label: 'i, ii, iii, ...' },
  { value: 'upperAlpha', label: 'A, B, C, ...' },
  { value: 'lowerAlpha', label: 'a, b, c, ...' },
  { value: 'koreanHangul', label: '가, 나, 다, ...' },
  { value: 'symbols', label: '*, †, ‡, §, ¶, #' },
];

export const NOTE_REFERENCE_POSITIONS: readonly { value: NoteReferencePosition; label: string }[] = [
  { value: 'superscript', label: '위첨자' },
  { value: 'subscript', label: '아래첨자' },
  { value: 'normal', label: '일반' },
];
