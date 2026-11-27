import { afterEach, describe, expect, it, vi } from 'vitest';
import { ColorRegistry, LayoutFrameElement, LayoutImageElement, LayoutPageElement } from 'layout-element';
import type { ResolvedCornerRadii } from 'layout-element/react';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const mockParentWithCornerRadii = (img: LayoutImageElement, contentCornerRadii: ResolvedCornerRadii): void => {
  Object.defineProperty(img, 'parentElement', {
    get: () => ({ engine: { contentCornerRadii } }) as unknown,
    configurable: true,
  });
};

describe('LayoutImageElement.refreshParentCornerClip', () => {
  it('부모 프레임이 없으면 클리핑 스타일을 해제한다', () => {
    const img = new LayoutImageElement();
    img.refreshParentCornerClip();
    expect(img.style.borderRadius).toBe('');
    expect(img.style.overflow).toBe('');
  });

  it('부모 프레임의 contentCornerRadii를 border-radius + overflow: hidden으로 반영한다', () => {
    const img = new LayoutImageElement();
    mockParentWithCornerRadii(img, { tl: 5, tr: 5, br: 5, bl: 5 });
    img.refreshParentCornerClip();
    expect(img.style.borderRadius).toBe('5mm 5mm 5mm 5mm');
    expect(img.style.overflow).toBe('hidden');
  });

  it('모든 모서리가 0이면 클리핑 스타일을 해제한다', () => {
    const img = new LayoutImageElement();
    mockParentWithCornerRadii(img, { tl: 0, tr: 0, br: 0, bl: 0 });
    img.refreshParentCornerClip();
    expect(img.style.borderRadius).toBe('');
    expect(img.style.overflow).toBe('');
  });
});

describe('LayoutFrameElement._renderRoundedBorder', () => {
  const createConnectedFrame = async (): Promise<LayoutFrameElement> => {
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
      borderColor: 'black',
      borderTopWidth: 1,
      borderRightWidth: 1,
      borderBottomWidth: 1,
      borderLeftWidth: 1,
    };
    page.appendChild(frame);
    document.body.appendChild(page);
    return frame;
  };

  it('borderRadius > 0이면 둥근 테두리 오버레이([border="rounded"])를 렌더링하고 직각 복귀 시 제거한다', async () => {
    const frame = await createConnectedFrame();
    frame.layout();
    expect(frame.shadowRoot?.querySelector('[border="rounded"]')).toBeNull();
    expect(frame.shadowRoot?.querySelector('[border="top"]')).not.toBeNull();

    frame.borderRadius = 5;
    const roundedOverlay = frame.shadowRoot?.querySelector('[border="rounded"]') as HTMLElement | null;
    expect(roundedOverlay).not.toBeNull();
    expect(roundedOverlay?.style.borderRadius).toBe('5mm 5mm 5mm 5mm');
    expect(frame.shadowRoot?.querySelector('[border="top"]')).toBeNull();

    frame.borderRadius = 0;
    expect(frame.shadowRoot?.querySelector('[border="rounded"]')).toBeNull();
    expect(frame.shadowRoot?.querySelector('[border="top"]')).not.toBeNull();
  });
});
