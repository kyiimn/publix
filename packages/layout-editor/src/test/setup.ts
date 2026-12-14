/**
 * jsdom lacks the browser `CSS` global; production code legitimately relies on
 * `CSS.escape` for id selectors. Install a minimal polyfill for tests only.
 */
const cssEscape = (value: string): string => {
  if (value.length === 0) return '';
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    const code = value.charCodeAt(i);
    if (i === 0 && code >= 0x30 && code <= 0x39) {
      out += `\\${code.toString(16)} `;
    } else if (/[^a-zA-Z0-9_-]/.test(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return out;
};

if (typeof globalThis.CSS !== "object" || typeof globalThis.CSS?.escape !== "function") {
  Object.defineProperty(globalThis, "CSS", {
    value: { escape: cssEscape },
    configurable: true,
    writable: true,
  });
}

/**
 * jsdom lacks `PointerEvent` (Base UI Checkbox/Popover 내부에서 사용).
 * `MouseEvent` 기반의 최소 폴리필을 제공한다.
 */
if (typeof globalThis.PointerEvent === "undefined") {
  class MockPointerEvent extends MouseEvent {
    pointerId: number;
    pointerType: string;
    isPrimary: boolean;
    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 0;
      this.pointerType = params.pointerType ?? '';
      this.isPrimary = params.isPrimary ?? false;
    }
  }
  Object.defineProperty(globalThis, "PointerEvent", {
    value: MockPointerEvent,
    configurable: true,
    writable: true,
  });
}

/**
 * jsdom returns `null` for `HTMLStyleElement.sheet` inside ShadowRoot.
 * Provide a minimal in-memory CSSStyleSheet polyfill for DOM integration tests.
 */
if (typeof HTMLStyleElement !== "undefined") {
  const sheetDescriptor = Object.getOwnPropertyDescriptor(HTMLStyleElement.prototype, "sheet");
  const sheetStore = new WeakMap<HTMLStyleElement, CSSStyleSheet>();
  Object.defineProperty(HTMLStyleElement.prototype, "sheet", {
    configurable: true,
    get(this: HTMLStyleElement): CSSStyleSheet | null {
      const nativeSheet = sheetDescriptor?.get?.call(this) ?? null;
      if (nativeSheet !== null) return nativeSheet;
      if (!this.isConnected && !(this.getRootNode() instanceof ShadowRoot)) return null;
      let polyfill = sheetStore.get(this);
      if (!polyfill) {
        const rules: Array<{ cssText: string; style: { setProperty: () => void; removeProperty: () => void } }> = [];
        polyfill = {
          cssRules: rules,
          insertRule(rule: string, index = rules.length): number {
            const clamped = Math.max(0, Math.min(index, rules.length));
            rules.splice(clamped, 0, {
              cssText: rule,
              style: { setProperty: () => {}, removeProperty: () => {} },
            });
            return clamped;
          },
          deleteRule(index: number): void {
            if (index >= 0 && index < rules.length) {
              rules.splice(index, 1);
            }
          },
        } as unknown as CSSStyleSheet;
        sheetStore.set(this, polyfill);
      }
      return polyfill;
    },
  });
}

/**
 * jsdom lacks `Element.scrollIntoView`. Production code (노트 마커 이동·프레임
 * 탐색)가 스크롤을 요청하므로 no-op 폴리필을 제공한다.
 */
if (typeof Element.prototype.scrollIntoView !== "function") {
  Element.prototype.scrollIntoView = (): void => {};
}
