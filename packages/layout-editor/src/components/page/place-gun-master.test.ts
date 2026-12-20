import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ColorRegistry, FontLoader } from 'layout-element';
import {
  buildRowTable,
  EditManager,
  LayoutDocumentElement,
  LayoutFrameElement,
  LayoutPageElement,
  overrideMasterFrameOnPage,
  PlaceGunController,
  projectMasterFramesForPage,
  type DocumentData,
  type PlaceGunItem,
} from 'layout-element/react';

const articleItem: PlaceGunItem = {
  contentType: 'text',
  subType: 'article',
  sourceId: 'art-1',
  title: '테스트 기사',
  content: { uid: 'art-1', title: '헤드라인', body: '본문 텍스트', byline: '' },
};

const imageItem: PlaceGunItem = {
  contentType: 'image',
  subType: 'image',
  sourceId: 'img-1',
  title: '테스트 사진',
  content: { uid: 'img-1', url: 'https://cdn.example/pic.jpg', caption: '캡션', width: 100, height: 80, dpi: 72 },
};

const syncProjectedForJsdom = (docEl: LayoutDocumentElement, rawDoc: DocumentData): void => {
  const pages = rawDoc.pages ?? [];
  const masters = rawDoc.masters ?? [];
  const table = buildRowTable(
    { width: rawDoc.width, height: rawDoc.height, spread: rawDoc.spreadPages ?? 1, ...(rawDoc.slotMode !== undefined && { slotMode: rawDoc.slotMode }) },
    pages,
  );
  pages.forEach((p, idx) => {
    const pageEl = docEl.items[idx];
    if (!pageEl || !p.id) return;
    for (const old of Array.from(pageEl.querySelectorAll('x-layout-frame[data-master-projected="true"]'))) {
      old.remove();
    }
    let slotPos = 0;
    for (const entry of table.values()) {
      if (entry.pageIndex === idx) { slotPos = entry.pos; break; }
    }
    const projected = projectMasterFramesForPage({
      pageId: p.id,
      masterId: p.masterId,
      overriddenMasterFrameIds: p.overriddenMasterFrameIds,
      detachedMasterFrameIds: p.detachedMasterFrameIds,
      slotPos,
      masters,
    });
    for (const pf of projected) {
      const fEl = document.createElement('x-layout-frame') as LayoutFrameElement;
      if (pf.id) fEl.id = pf.id;
      fEl.data = pf;
      pageEl.appendChild(fEl);
    }
  });
};

const mountedManagers: EditManager[] = [];

beforeAll(async () => {
  if (!document.fonts) {
    Object.defineProperty(document, 'fonts', {
      value: { clear: () => { }, add: () => { }, check: () => true },
      configurable: true,
    });
  } else if (typeof document.fonts.check !== 'function') {
    Object.defineProperty(document.fonts, 'check', {
      value: () => true,
      configurable: true,
    });
  }
  await FontLoader.getInstance().init([{ family: 'sans-serif', ttfFilename: '', base64Data: '' }]);
  ColorRegistry.getInstance().init({});
});

beforeEach(() => {
  vi.spyOn(FontLoader.getInstance(), 'getFontFamily').mockReturnValue('sans-serif');
  const origRect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.style.width === '100mm') {
      return { width: 378, height: 1, top: 0, left: 0, bottom: 1, right: 378, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    }
    return origRect.call(this);
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
    clearRect: () => { },
    fillRect: () => { },
    drawImage: () => { },
    save: () => { },
    restore: () => { },
    scale: () => { },
    translate: () => { },
    beginPath: () => { },
    closePath: () => { },
    rect: () => { },
    clip: () => { },
    stroke: () => { },
    fill: () => { },
  } as unknown as CanvasRenderingContext2D));
});

afterEach(() => {
  for (const m of mountedManagers.splice(0)) {
    m.reset();
  }
  vi.restoreAllMocks();
});

const buildDocWithProjectedMaster = (): {
  docEl: LayoutDocumentElement;
  pageEl: LayoutPageElement;
  manager: EditManager;
  controller: PlaceGunController;
} => {
  const docEl = document.createElement('x-layout-document') as LayoutDocumentElement;
  const initialDoc: DocumentData = {
    width: 210,
    height: 297,
    columns: 2,
    gap: 5,
    paragraphStyle: { lineGap: 1.2 },
    textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
    masters: [
      {
        id: 'm-1',
        prefix: 'A',
        name: '마스터',
        pages: [
          {
            id: 'slot-0',
            width: 210,
            height: 297,
            columns: 2,
            gap: 5,
            paragraphStyle: { lineGap: 1.2 },
            textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
            children: [
              {
                id: 'mf-primary-text',
                type: 'frame',
                position: 'absolute',
                left: 10,
                top: 10,
                width: 80,
                height: 60,
                primaryFlow: 'text',
                children: { type: 'text-frame', content: '' },
              },
              {
                id: 'mf-primary-image',
                type: 'frame',
                position: 'absolute',
                left: 100,
                top: 10,
                width: 80,
                height: 60,
                primaryFlow: 'image',
                children: { type: 'image', url: '', x: 0, y: 0, width: 80, height: 60, dpi: 72 },
              },
              {
                id: 'mf-locked-text',
                type: 'frame',
                position: 'absolute',
                left: 10,
                top: 80,
                width: 80,
                height: 40,
                allowMasterOverride: false,
                children: { type: 'text-frame', content: '' },
              },
              {
                id: 'mf-group',
                type: 'frame',
                position: 'absolute',
                left: 10,
                top: 130,
                width: 160,
                height: 60,
                role: 'group-article',
                children: [
                  {
                    id: 'mf-g-title',
                    type: 'frame',
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    width: 160,
                    height: 20,
                    role: 'title',
                    children: { type: 'text-frame', content: '' },
                  },
                  {
                    id: 'mf-g-body',
                    type: 'frame',
                    position: 'absolute',
                    left: 0,
                    top: 25,
                    width: 160,
                    height: 35,
                    role: 'body',
                    children: { type: 'text-frame', content: '' },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
    pages: [
      {
        id: 'page-1',
        width: 210,
        height: 297,
        columns: 2,
        gap: 5,
        paragraphStyle: { lineGap: 1.2 },
        textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
        masterId: 'm-1',
        children: [],
      },
    ],
  };
  docEl.data = initialDoc;
  syncProjectedForJsdom(docEl, initialDoc);

  const pageEl = docEl.items[0]!;
  const manager = docEl.editManager;
  mountedManagers.push(manager);
  const controller = new PlaceGunController(manager);
  return { docEl, pageEl, manager, controller };
};

describe('Wave 2 PlaceGun & Primary Frame DOM 통합', () => {
  it('PlaceGunController.handleFrameMouseDown: 호환 아이템만 자동 Override하고 불일치/allowMasterOverride=false는 차단한다', () => {
    const { docEl, pageEl, manager, controller } = buildDocWithProjectedMaster();
    const autoOverrideSpy = vi.fn(({ pageId, rootMasterOriginId, targetMasterOriginId }) => {
      const current = { ...docEl.data, pages: docEl.items.map((p) => p.data) };
      const res = overrideMasterFrameOnPage(current, pageId, rootMasterOriginId, 0);
      if (!res) return null;
      docEl.data = res.doc;
      syncProjectedForJsdom(docEl, res.doc);
      const targetCreatedId = res.originToCreatedIdMap.get(targetMasterOriginId) ?? res.createdFrameId;
      return docEl.querySelector<LayoutFrameElement>(`x-layout-frame[id="${targetCreatedId}"]`);
    });
    manager.setMasterAutoOverrideHandler(autoOverrideSpy);
    manager.loadPlaceGun([imageItem, articleItem, articleItem]);

    const mkMouseDown = () => new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true });

    // 1. 텍스트 전용(allowMasterOverride: false) 프레임에 이미지 클릭 → 거부 + autoOverride 미호출
    const lockedProj = pageEl.querySelector<LayoutFrameElement>('[id="masterproj:page-1:mf-locked-text"]')!;
    expect(lockedProj.getAttribute('data-master-allow-override')).toBe('false');
    expect(controller.handleFrameMouseDown(lockedProj, mkMouseDown())).toBe(false);
    expect(autoOverrideSpy).not.toHaveBeenCalled();

    // 2. imageItem으로 mf-locked-text 대신 mf-primary-text 클릭 → image는 텍스트 프레임과 비호환이 아니라
    // caption fallback이 동작할 수 있으므로, element 타입이 아닌 이미지 전용 mf-primary-image에 textItem 테스트!
    manager.loadPlaceGun([articleItem, imageItem]);
    const primaryImgProj = pageEl.querySelector<LayoutFrameElement>('[id="masterproj:page-1:mf-primary-image"]')!;
    expect(controller.handleFrameMouseDown(primaryImgProj, mkMouseDown())).toBe(false);
    expect(autoOverrideSpy).not.toHaveBeenCalled();

    // 3. group-article 내부 자식 투영 프레임(mf-g-title) 클릭 → root(mf-group)를 자동 Override하고 originToCreatedIdMap으로 정확히 타겟 매칭
    const childProj = pageEl.querySelector<LayoutFrameElement>('[id="masterproj:page-1:mf-g-title"]')!;
    const afterSpy = vi.fn();
    manager.addEventListener('placeGunAfter', afterSpy);

    expect(controller.handleFrameMouseDown(childProj, mkMouseDown())).toBe(true);
    expect(autoOverrideSpy).toHaveBeenCalledTimes(1);
    expect(autoOverrideSpy).toHaveBeenCalledWith({
      pageId: 'page-1',
      rootMasterOriginId: 'mf-group',
      targetMasterOriginId: 'mf-g-title',
    });
    expect(afterSpy).toHaveBeenCalledTimes(1);
    const localPage = docEl.items[0]!.data;
    expect(localPage.overriddenMasterFrameIds).toEqual(['mf-group']);
    const localGroup = localPage.children!.find((f) => f.masterOriginId === 'mf-group')!;
    const titleEl = docEl.querySelector<LayoutFrameElement>(`x-layout-frame[id="${localGroup.children && Array.isArray(localGroup.children) ? localGroup.children[0]!.id : ''}"]`)!;
    expect(titleEl.contentUid).toBe('art-1');
  });

  it('PlaceGunController.handleDocumentMouseDown: 빈 페이지 클릭 시 1순위(로컬 빈 Primary) → 2순위(투영 Primary) 순으로 자동 수용한다', () => {
    const { docEl, pageEl, manager, controller } = buildDocWithProjectedMaster();
    const autoOverrideSpy = vi.fn(({ pageId, rootMasterOriginId, targetMasterOriginId }) => {
      const current = { ...docEl.data, pages: docEl.items.map((p) => p.data) };
      const res = overrideMasterFrameOnPage(current, pageId, rootMasterOriginId, 0);
      if (!res) return null;
      docEl.data = res.doc;
      syncProjectedForJsdom(docEl, res.doc);
      const targetCreatedId = res.originToCreatedIdMap.get(targetMasterOriginId) ?? res.createdFrameId;
      return docEl.querySelector<LayoutFrameElement>(`x-layout-frame[id="${targetCreatedId}"]`);
    });
    manager.setMasterAutoOverrideHandler(autoOverrideSpy);

    // 먼저 투영 상태에서 빈 페이지 영역에 articleItem 클릭 → 2순위 투영 Primary Text 자동 Override & 주입
    manager.loadPlaceGun([articleItem, imageItem]);
    const mkDocDown = () => new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true });

    expect(controller.handleDocumentMouseDown(pageEl, mkDocDown())).toBe(true);
    expect(autoOverrideSpy).toHaveBeenCalledWith({
      pageId: 'page-1',
      rootMasterOriginId: 'mf-primary-text',
      targetMasterOriginId: 'mf-primary-text',
    });

    // 이제 미리 Override된 빈 로컬 Primary Image 프레임을 만든 뒤 빈 페이지 클릭 → 1순위 로컬 프레임 직접 수용 (autoOverride 추가 호출 없음!)
    const cur = { ...docEl.data, pages: docEl.items.map((p) => p.data) };
    const preOver = overrideMasterFrameOnPage(cur, 'page-1', 'mf-primary-image', 0)!;
    docEl.data = preOver.doc;
    syncProjectedForJsdom(docEl, preOver.doc);
    autoOverrideSpy.mockClear();

    expect(controller.handleDocumentMouseDown(docEl.items[0]!, mkDocDown())).toBe(true);
    expect(autoOverrideSpy).not.toHaveBeenCalled();
    const imgEl = docEl.querySelector<LayoutFrameElement>(`x-layout-frame[id="${preOver.createdFrameId}"]`)!;
    expect(imgEl.contentUid).toBe('img-1');
  });

  it('EditManager + Primary Frame: textEditMode 클릭 및 더블클릭 시 masterPrimaryActivateRequest를 좌표와 함께 발행한다', () => {
    const { pageEl, manager } = buildDocWithProjectedMaster();
    const primaryReqSpy = vi.fn();
    manager.addEventListener('masterPrimaryActivateRequest', (e) => {
      if (e.masterPrimaryActivateDetail) primaryReqSpy(e.masterPrimaryActivateDetail);
    });

    const primaryTextProj = pageEl.querySelector<LayoutFrameElement>('[id="masterproj:page-1:mf-primary-text"]')!;
    expect(primaryTextProj.getAttribute('data-master-primary')).toBe('text');

    // 텍스트 편집 모드에서 Primary Text 투영 프레임 클릭 → clientX/clientY 포함 발화
    manager.textEditMode = true;
    primaryTextProj.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 120, clientY: 240, bubbles: true, composed: true, cancelable: true }));
    expect(primaryReqSpy).toHaveBeenCalledWith({
      pageId: 'page-1',
      rootMasterOriginId: 'mf-primary-text',
      targetMasterOriginId: 'mf-primary-text',
      kind: 'text',
      clientX: 120,
      clientY: 240,
    });

    // 더블클릭 시에도 Primary Image 발화
    manager.textEditMode = false;
    manager.layoutEditMode = true;
    const primaryImgProj = pageEl.querySelector<LayoutFrameElement>('[id="masterproj:page-1:mf-primary-image"]')!;
    expect(primaryImgProj.getAttribute('data-master-primary')).toBe('image');
    primaryImgProj.dispatchEvent(new MouseEvent('dblclick', { button: 0, clientX: 300, clientY: 150, bubbles: true, composed: true, cancelable: true }));
    expect(primaryReqSpy).toHaveBeenCalledWith({
      pageId: 'page-1',
      rootMasterOriginId: 'mf-primary-image',
      targetMasterOriginId: 'mf-primary-image',
      kind: 'image',
      clientX: 300,
      clientY: 150,
    });
  });

  it('실제 DOM 마운트 E2E: 핸들러 미등록 단독 EditManager에서도 2페이지 여백 mousedown 시 document.element가 page-2 Primary에 자동 Override+주입한다', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.style?.width === '100mm') {
        return {
          width: 377.9527559,
          height: 1,
          top: 0,
          left: 0,
          bottom: 1,
          right: 377.9527559,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return {
        width: 0,
        height: 0,
        top: 0,
        left: 0,
        bottom: 0,
        right: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect;
    });

    const docEl = document.createElement('x-layout-document') as LayoutDocumentElement;
    docEl.data = {
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      masters: [
        {
          id: 'm-1',
          prefix: 'A',
          name: '마스터',
          pages: [
            {
              id: 'slot-0',
              width: 210,
              height: 297,
              columns: 2,
              gap: 5,
              paragraphStyle: { lineGap: 1.2 },
              textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
              children: [
                {
                  id: 'mf-primary-text',
                  type: 'frame',
                  position: 'absolute',
                  left: 10,
                  top: 10,
                  width: 80,
                  height: 60,
                  primaryFlow: 'text',
                  children: { type: 'text-frame', content: '' },
                },
              ],
            },
          ],
        },
      ],
      pages: [
        {
          id: 'page-1',
          width: 210,
          height: 297,
          columns: 2,
          gap: 5,
          paragraphStyle: { lineGap: 1.2 },
          textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
          masterId: 'm-1',
          children: [],
        },
        {
          id: 'page-2',
          width: 210,
          height: 297,
          columns: 2,
          gap: 5,
          paragraphStyle: { lineGap: 1.2 },
          textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
          masterId: 'm-1',
          children: [],
        },
      ],
    };

    document.body.appendChild(docEl);
    try {
      const page1El = docEl.items[0]!;
      const page2El = docEl.items[1]!;
      expect(page1El.querySelector('x-layout-frame[data-master-projected="true"]')).not.toBeNull();
      expect(page2El.querySelector('x-layout-frame[data-master-projected="true"]')).not.toBeNull();

      const manager = docEl.editManager;
      mountedManagers.push(manager);
      manager.loadPlaceGun([articleItem]);

      // page2El 빈 영역에 실제 DOM mousedown 디스패치 → <x-layout-document>의 _onPlaceGunMouseDown 통과
      page2El.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, composed: true, cancelable: true }));

      expect(manager.placeGunItems).toHaveLength(0);
      const docAfter = docEl.data;
      expect(docAfter.pages?.[0]?.overriddenMasterFrameIds).toBeUndefined();
      expect(docAfter.pages?.[1]?.overriddenMasterFrameIds).toEqual(['mf-primary-text']);
      expect(docAfter.pages?.[1]?.children?.[0]?.masterOriginId).toBe('mf-primary-text');
      const livePage2 = docEl.items[1]!;
      const createdFrame = livePage2.querySelector<LayoutFrameElement>(
        'x-layout-frame:not([data-master-projected="true"])',
      );
      expect(createdFrame?.contentUid).toBe('art-1');
    } finally {
      docEl.remove();
    }
  });

  it('LayoutFrameElement: primaryFlow가 설정된 프레임은 allowMasterOverride=false를 거부한다', () => {
    const frame = document.createElement('x-layout-frame') as LayoutFrameElement;
    frame.primaryFlow = 'text';
    expect(frame.primaryFlow).toBe('text');
    expect(frame.allowMasterOverride).toBe(true);

    frame.allowMasterOverride = false;
    expect(frame.allowMasterOverride).toBe(true);
    expect(frame.getAttribute('data-master-allow-override')).toBeNull();
    expect(frame.getAttribute('data-master-primary')).toBe('text');
  });

  it('2차 layout() 사이클 후에도 투영 프레임의 data-master-origin-id·allow-override·primary 속성이 유지된다', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.style?.width === '100mm') {
        return { width: 377.9527559, height: 1, top: 0, left: 0, bottom: 1, right: 377.9527559, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      return { width: 0, height: 0, top: 0, left: 0, bottom: 0, right: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });

    const docEl = document.createElement('x-layout-document') as LayoutDocumentElement;
    docEl.data = {
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      masters: [
        {
          id: 'm-1',
          prefix: 'A',
          name: '마스터',
          pages: [
            {
              id: 'slot-0',
              width: 210,
              height: 297,
              columns: 2,
              gap: 5,
              paragraphStyle: { lineGap: 1.2 },
              textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
              children: [
                {
                  id: 'mf-primary-text',
                  type: 'frame',
                  position: 'absolute',
                  left: 10,
                  top: 10,
                  width: 80,
                  height: 60,
                  primaryFlow: 'text',
                  children: { type: 'text-frame', content: '' },
                },
                {
                  id: 'mf-locked',
                  type: 'frame',
                  position: 'absolute',
                  left: 10,
                  top: 80,
                  width: 80,
                  height: 30,
                  allowMasterOverride: false,
                },
              ],
            },
          ],
        },
      ],
      pages: [
        {
          id: 'page-1',
          width: 210,
          height: 297,
          columns: 2,
          gap: 5,
          paragraphStyle: { lineGap: 1.2 },
          textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
          masterId: 'm-1',
          children: [],
        },
      ],
    };

    document.body.appendChild(docEl);
    try {
      // 2차 layout() 실행 (setMasterContext가 false를 반환하고 기존 투영 엔진을 재사용하는 경로)
      docEl.layout();
      const pageEl = docEl.items[0]!;
      const primaryEl = pageEl.querySelector<LayoutFrameElement>('[id="masterproj:page-1:mf-primary-text"]')!;
      const lockedEl = pageEl.querySelector<LayoutFrameElement>('[id="masterproj:page-1:mf-locked"]')!;

      expect(primaryEl.getAttribute('data-master-projected')).toBe('true');
      expect(primaryEl.getAttribute('data-master-origin-id')).toBe('mf-primary-text');
      expect(primaryEl.getAttribute('data-master-primary')).toBe('text');
      expect(lockedEl.getAttribute('data-master-projected')).toBe('true');
      expect(lockedEl.getAttribute('data-master-origin-id')).toBe('mf-locked');
      expect(lockedEl.getAttribute('data-master-allow-override')).toBe('false');
    } finally {
      docEl.remove();
    }
  });
});
