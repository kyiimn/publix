import { describe, expect, it } from 'vitest';
import type { DocumentData, LayoutFrameElement } from 'layout-element/react';
import { buildPreflightContext } from '../../lib/preflight/preflight-context';
import { readInfoFrameContent } from './frame-content';

const textFrame = (index: number, content?: string): unknown => ({
  type: 'frame', id: `f${index}`, position: 'absolute', left: 10, top: 10 + index * 60, width: 60, height: 30,
  children: { type: 'text-frame', id: `t${index}`, ...(content !== undefined && { content }) },
});
const imageFrame = (patch: Record<string, unknown> = {}): unknown => ({
  type: 'frame', id: 'f0', position: 'absolute', left: 10, top: 10, width: 100, height: 50,
  children: {
    type: 'image', id: 'i0', url: 'a.jpg', dpi: 300, objectFit: 'fill', textWrapMode: 'none',
    originalWidth: 50, originalHeight: 50, ...patch,
  },
});
const makeDoc = (children: unknown[], stories?: unknown[]): DocumentData => ({
  width: 200, height: 300, columns: 1, gap: 0,
  paragraphStyle: { lineGap: 1.5, lineGapMode: 'ratio' }, textStyle: { fontSize: 5 },
  ...(stories && { stories }),
  pages: [{ id: 'p1', width: 200, height: 300, columns: 1, gap: 0, paragraphStyle: {}, textStyle: {}, children }],
} as unknown as DocumentData);

/** 실제 엔진으로 조판한 프레임을 요소처럼 감싼다. */
const framesOf = (doc: DocumentData): LayoutFrameElement[] =>
  buildPreflightContext(doc).frames.map(({ frameEngine }) => ({ engine: frameEngine }) as unknown as LayoutFrameElement);
const readAll = (doc: DocumentData) => framesOf(doc).map((frame) => readInfoFrameContent([frame]));

const PARAGRAPH = '가나다라 마바사아\n';

describe('readInfoFrameContent — 텍스트', () => {
  it('모두 들어가면 넘침이 0이고 줄바꿈은 세지 않는다', () => {
    expect(readAll(makeDoc([textFrame(0, '가나 다\n라')]))).toEqual([
      { kind: 'text', frameChars: 5, totalChars: 5, oversetChars: 0, isThreaded: false },
    ]);
  });

  it('문단 경계에서 시작한 넘침도 센다', () => {
    const [content] = readAll(makeDoc([textFrame(0, PARAGRAPH.repeat(6).trimEnd())]));
    expect(content).toEqual({ kind: 'text', frameChars: 36, totalChars: 54, oversetChars: 18, isThreaded: false });
  });

  it('문단 중간에서 시작한 넘침은 실제 숨은 글자 수를 센다', () => {
    const [content] = readAll(makeDoc([textFrame(0, '가나다라마바사아자차 '.repeat(20))]));
    expect(content).toEqual({
      kind: 'text', frameChars: 120, totalChars: 220, oversetChars: 100, isThreaded: false,
    });
  });

  it('스레드에서 문단 중간 분할이 일어나도 contentFrom 기준으로 마지막 넘침을 정확히 센다', () => {
    const doc = makeDoc([textFrame(0), textFrame(1)], [
      { id: 's', textFrameIds: ['t0', 't1'], content: '가나다라마바사아자차 '.repeat(30) },
    ]);
    const [first, second] = readAll(doc);
    expect(first).toEqual({ kind: 'text', frameChars: 120, totalChars: 330, oversetChars: null, isThreaded: true });
    expect(second).toEqual({ kind: 'text', frameChars: 120, totalChars: 330, oversetChars: 90, isThreaded: true });
  });

  it('contentFrom이 음수인 합성 상태에서도 앞 프레임 배치 글자 수를 0으로 클램프한다', () => {
    const doc = makeDoc([textFrame(0, '가나다라')]);
    const frames = framesOf(doc);
    const engine = frames[0] as unknown as { engine: { contentElement: { contentFrom: number } } };
    Object.defineProperty(engine.engine.contentElement, 'contentFrom', { value: -1, configurable: true });
    expect(readInfoFrameContent([frames[0]!])).toEqual({
      kind: 'text', frameChars: 4, totalChars: 4, oversetChars: 0, isThreaded: false,
    });
  });

  it('스레드 중간 프레임은 이어짐(null), 마지막 프레임은 스토리 기준 넘침을 낸다', () => {
    const doc = makeDoc([textFrame(0), textFrame(1)], [
      { id: 's', textFrameIds: ['t0', 't1'], content: PARAGRAPH.repeat(12) },
    ]);
    expect(readAll(doc)).toEqual([
      { kind: 'text', frameChars: 36, totalChars: 108, oversetChars: null, isThreaded: true },
      { kind: 'text', frameChars: 36, totalChars: 108, oversetChars: 36, isThreaded: true },
    ]);
  });

  it('3단 스레드의 중간·마지막 프레임과 넘침 0인 꼬리, 빈 프레임, 이모지(UTF-16)를 정확히 센다', () => {
    const fitDoc = makeDoc([textFrame(0), textFrame(1), textFrame(2)], [
      { id: 's', textFrameIds: ['t0', 't1', 't2'], content: PARAGRAPH.repeat(12) },
    ]);
    expect(readAll(fitDoc)).toEqual([
      { kind: 'text', frameChars: 36, totalChars: 108, oversetChars: null, isThreaded: true },
      { kind: 'text', frameChars: 36, totalChars: 108, oversetChars: null, isThreaded: true },
      { kind: 'text', frameChars: 36, totalChars: 108, oversetChars: 0, isThreaded: true },
    ]);
    expect(readAll(makeDoc([textFrame(0, '')]))).toEqual([
      { kind: 'text', frameChars: 0, totalChars: 0, oversetChars: 0, isThreaded: false },
    ]);
    // UTF-16 코드 유닛 기준(엔진 totalChars/visibleChars와 동일)
    expect(readAll(makeDoc([textFrame(0, '가😀')]))).toEqual([
      { kind: 'text', frameChars: 3, totalChars: 3, oversetChars: 0, isThreaded: false },
    ]);
  });

  it('숨김 처리된 스레드 마지막 프레임은 이어짐 대신 isHiddenThreaded를 표시한다 (합성 계약 테스트)', () => {
    const doc = makeDoc([textFrame(0), textFrame(1)], [
      { id: 's', textFrameIds: ['t0', 't1'], content: PARAGRAPH.repeat(12) },
    ]);
    const frames = framesOf(doc);
    const tail = frames[1] as unknown as { engine: { visible: boolean; contentElement: { isThreadTail: boolean } } };
    // 엔진의 숨김+isThreadTail=false 조합 계약을 직접 주입해 분기를 검증한다.
    Object.defineProperty(tail.engine, 'visible', { value: false, configurable: true });
    Object.defineProperty(tail.engine.contentElement, 'isThreadTail', { value: false, configurable: true });
    expect(readInfoFrameContent([frames[1]!])).toEqual({
      kind: 'text', frameChars: 36, totalChars: 108, oversetChars: null, isThreaded: true, isHiddenThreaded: true,
    });
  });
});

describe('readInfoFrameContent — 이미지·기타', () => {
  it('유효 해상도는 두 축 중 낮은 값(X·Y 모두)이고 배율은 축별로 낸다', () => {
    expect(readAll(makeDoc([imageFrame()]))).toEqual([
      { kind: 'image', baseDpi: 300, scale: { effectiveDpi: 150, scaleXPct: 200, scaleYPct: 100 } },
    ]);
    // Y축 확대가 더 큰 경우(원본 100x25 → 표시 100x50): 유효 해상도는 Y축 기준 150 dpi
    expect(readAll(makeDoc([imageFrame({ originalWidth: 100, originalHeight: 25 })]))).toEqual([
      { kind: 'image', baseDpi: 300, scale: { effectiveDpi: 150, scaleXPct: 100, scaleYPct: 200 } },
    ]);
  });

  it('원본 크기를 모르거나 표시 크기가 0이면 배율을 추정하지 않고, 비어 있거나 표이면 null이다', () => {
    expect(readAll(makeDoc([imageFrame({ originalWidth: undefined })]))).toEqual([
      { kind: 'image', baseDpi: 300, scale: null },
    ]);
    expect(readAll(makeDoc([imageFrame({ originalHeight: undefined })]))).toEqual([
      { kind: 'image', baseDpi: 300, scale: null },
    ]);
    expect(readAll(makeDoc([imageFrame({ originalWidth: 0 })]))).toEqual([
      { kind: 'image', baseDpi: 300, scale: null },
    ]);
    expect(readAll(makeDoc([imageFrame({ originalHeight: 0 })]))).toEqual([
      { kind: 'image', baseDpi: 300, scale: null },
    ]);
    expect(readAll(makeDoc([imageFrame({ url: '' })]))).toEqual([null]);
    expect(readAll(makeDoc([imageFrame({ url: '   ' })]))).toEqual([null]);
    const zeroFrame = {
      type: 'frame', id: 'f0', position: 'absolute', left: 10, top: 10, width: 0, height: 50,
      children: { type: 'image', id: 'i0', url: 'a.jpg', dpi: 300, objectFit: 'fill', textWrapMode: 'none', originalWidth: 50, originalHeight: 50 },
    };
    expect(readAll(makeDoc([zeroFrame]))).toEqual([{ kind: 'image', baseDpi: 300, scale: null }]);
    const tableFrame = {
      type: 'frame', id: 'ft', position: 'absolute', left: 10, top: 10, width: 40, height: 20,
      children: { type: 'table', id: 'tbl', colWidths: [40], children: [] },
    };
    expect(readAll(makeDoc([tableFrame]))).toEqual([null]);
  });

  it('유효하지 않은 dpi는 기본값(DEFAULT_IMAGE_DPI=72)으로 대체하고, 반올림·최소 1 dpi 하한을 적용한다', () => {
    for (const dpi of [0, -1, Number.NaN, undefined]) {
      expect(readAll(makeDoc([imageFrame({ dpi })]))).toEqual([
        { kind: 'image', baseDpi: 72, scale: { effectiveDpi: 36, scaleXPct: 200, scaleYPct: 100 } },
      ]);
    }
    expect(readAll(makeDoc([imageFrame({ dpi: 299.6, originalWidth: 0.1, originalHeight: 0.1 })]))).toEqual([
      { kind: 'image', baseDpi: 300, scale: { effectiveDpi: 1, scaleXPct: 100000, scaleYPct: 50000 } },
    ]);
  });

  it('프레임이 없거나 여럿이면 null이다', () => {
    const frames = framesOf(makeDoc([textFrame(0, '가'), textFrame(1, '나')]));
    expect(readInfoFrameContent(frames)).toBeNull();
    expect(readInfoFrameContent([])).toBeNull();
  });
});
