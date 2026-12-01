import { afterEach, describe, expect, it, vi } from 'vitest';
import { ColorRegistry, LayoutFrameElement, LayoutImageElement, LayoutPageElement } from 'layout-element';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const mockParentIsEllipse = (img: LayoutImageElement, isEllipse: boolean): void => {
  Object.defineProperty(img, 'parentElement', {
    get: () => ({ engine: { isEllipse } }) as unknown,
    configurable: true,
  });
};

describe('LayoutImageElement.refreshParentShapeClip', () => {
  it('부모 프레임이 타원이면 clip-path ellipse를 적용하고 borderRadius를 해제한다', () => {
    const img = new LayoutImageElement();
    mockParentIsEllipse(img, true);
    img.refreshParentShapeClip();
    expect(img.style.clipPath).toBe('ellipse(50% 50% at 50% 50%)');
    expect(img.style.borderRadius).toBe('');
  });

  it('부모 프레임이 사각형이면 clip-path만 해제한다', () => {
    const img = new LayoutImageElement();
    mockParentIsEllipse(img, false);
    img.style.clipPath = 'ellipse(50% 50% at 50% 50%)';
    img.refreshParentShapeClip();
    expect(img.style.clipPath).toBe('');
  });
});

describe('LayoutFrameElement._renderEllipseOverlay', () => {
  const createConnectedEllipseFrame = async (): Promise<LayoutFrameElement> => {
    await ColorRegistry.getInstance().init({ black: { c: 0, m: 0, y: 0, k: 255 } });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 377.95,
      height: 377.95,
      top: 0,
      left: 0,
      right: 377.95,
      bottom: 377.95,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const page = new LayoutPageElement();
    page.data = {
      id: 'p1',
      pageNumber: 1,
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      children: [],
    };
    const frame = new LayoutFrameElement();
    frame.data = {
      type: 'frame',
      id: 'f1',
      position: 'absolute',
      left: 10,
      top: 10,
      width: 40,
      height: 40,
      shape: 'ellipse',
      backgroundColor: 'black',
      borderColor: 'black',
      borderTopWidth: 1,
      borderRightWidth: 2,
      borderBottomWidth: 1,
      borderLeftWidth: 1,
    };
    page.appendChild(frame);
    document.body.appendChild(page);
    return frame;
  };

  it('타원 프레임은 단일 SVG 오버레이(배경+테두리 ellipse)를 렌더링하고 사각형 복귀 시 제거한다', async () => {
    const frame = await createConnectedEllipseFrame();
    frame.layout();

    const svg = frame.shadowRoot?.querySelector('svg[data-ellipse-overlay]');
    expect(svg).not.toBeNull();
    const ellipses = svg?.querySelectorAll('ellipse');
    expect(ellipses?.length).toBe(2); // 배경 1 + 테두리 1
    expect(svg?.querySelector('ellipse')?.getAttribute('fill')).not.toBe('none');

    frame.shape = 'rect';
    expect(frame.shadowRoot?.querySelector('svg[data-ellipse-overlay]')).toBeNull();
  });

  it('4면 두께가 전부 0이면 테두리 ellipse(검정 stroke)를 그리지 않는다', async () => {
    const frame = await createConnectedEllipseFrame();
    frame.data = { ...frame.data, borderTopWidth: 0, borderRightWidth: 0, borderBottomWidth: 0, borderLeftWidth: 0 };
    frame.layout();
    const svg = frame.shadowRoot?.querySelector('svg[data-ellipse-overlay]');
    // 테두리 ellipse는 borderColor(검정) stroke로 그려진다 — 없어야 한다.
    expect(svg?.querySelector('ellipse[stroke="#000000"]')).toBeNull();
    // 배경 ellipse는 그대로 남는다 (fill 검정).
    expect(svg?.querySelector('ellipse[fill="#000000FF"]')).not.toBeNull();
  });

  it('테두리 ellipse의 stroke-width는 4면 최대 두께를 ppm으로 환산한 값이다', async () => {
    const frame = await createConnectedEllipseFrame();
    frame.layout();
    const stroke = frame.shadowRoot?.querySelector('ellipse[stroke="#000000"]');
    expect(stroke).not.toBeNull();
    // mock getBoundingClientRect(377.95px) → ppm = 377.95 / 100, 최대 두께 2mm
    const ppm = 377.95 / 100;
    expect(stroke?.getAttribute('stroke-width')).toBe(String(Math.ceil(2 * ppm)));
  });

  it('사각형 복귀 시 :host 배경이 원복된다', async () => {
    const frame = await createConnectedEllipseFrame();
    frame.layout();
    const hostRule = frame.shadowRoot
      ?.querySelector('style')
      ?.sheet?.cssRules[0] as CSSStyleRule | undefined;
    expect(hostRule?.style.backgroundColor).toBe('transparent');

    frame.shape = 'rect';
    expect(hostRule?.style.backgroundColor).not.toBe('transparent');
  });

  it('show-placeholder-borders + 테두리 없음이면 placeholder ellipse를 렌더링한다', async () => {
    await ColorRegistry.getInstance().init({ black: { c: 0, m: 0, y: 0, k: 255 } });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 377.95,
      height: 377.95,
      top: 0,
      left: 0,
      right: 377.95,
      bottom: 377.95,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const page = new LayoutPageElement();
    page.data = {
      id: 'p1',
      pageNumber: 1,
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      children: [],
    };
    const frame = new LayoutFrameElement();
    frame.data = {
      type: 'frame',
      id: 'f1',
      position: 'absolute',
      left: 10,
      top: 10,
      width: 40,
      height: 40,
      shape: 'ellipse',
    };
    page.appendChild(frame);
    document.body.appendChild(page);
    frame.setAttribute('show-placeholder-borders', '');
    frame.layout();

    const ph = frame.shadowRoot?.querySelector('ellipse[stroke="#aaaaaa"]');
    expect(ph).not.toBeNull();
    expect(ph?.getAttribute('stroke-dasharray')).toBe('4 3');
  });

  it('사각형/둥근 테두리 프레임에서 타원으로 전환 시 기존 테두리 DOM 잔여물을 제거한다', async () => {
    const frame = await createConnectedEllipseFrame();
    // 1) 직선 4-div 테두리 → 타원 전환
    frame.shape = 'rect';
    frame.layout();
    expect(frame.shadowRoot?.querySelectorAll('div[border]').length).toBeGreaterThan(0);

    frame.shape = 'ellipse';
    expect(frame.shadowRoot?.querySelectorAll('div[border]').length).toBe(0);
    expect(frame.shadowRoot?.querySelector('svg[data-ellipse-overlay]')).not.toBeNull();

    // 2) 둥근 테두리 오버레이 → 타원 전환
    frame.shape = 'rect';
    frame.borderRadius = 5;
    frame.layout();
    expect(frame.shadowRoot?.querySelector('div[border="rounded"]')).not.toBeNull();

    frame.shape = 'ellipse';
    expect(frame.shadowRoot?.querySelector('div[border="rounded"]')).toBeNull();
    expect(frame.shadowRoot?.querySelector('svg[data-ellipse-overlay]')).not.toBeNull();
  });

  it('타원 프레임에서 borderRadius 변경 시 자식 이미지의 타원 클리핑이 유지되고 borderRadius는 지워진다', async () => {
    const frame = await createConnectedEllipseFrame();
    const img = new LayoutImageElement();
    vi.spyOn(img, 'render').mockResolvedValue(undefined);
    frame.appendChild(img);
    frame.layout();
    expect(img.style.clipPath).toBe('ellipse(50% 50% at 50% 50%)');
    expect(img.style.borderRadius).toBe('');

    frame.borderRadius = 8;
    expect(img.style.clipPath).toBe('ellipse(50% 50% at 50% 50%)');
    expect(img.style.borderRadius).toBe('');

    // 이미지 단독 layout() 호출 시에도 타원 클리핑이 우선 유지된다.
    img.layout();
    expect(img.style.clipPath).toBe('ellipse(50% 50% at 50% 50%)');
    expect(img.style.borderRadius).toBe('');
  });
});
