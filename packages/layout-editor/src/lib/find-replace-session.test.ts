import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ColorRegistry,
  FontLoader,
  LayoutDocumentElement,
  LayoutTextFrameElement,
  DEFAULT_FOOTNOTE_OPTIONS,
  type DocumentData,
  type FrameData,
  type PageData,
  type StoryData,
} from "layout-element";
import {
  applyHighlights,
  replaceAllMatches,
  replaceMatch,
  runFindText,
  type FindReplaceSessionDeps,
} from "./find-replace-session";
import { readPageDataFlushed } from "./read-page-data";

/** 리소스 로더 스텁 — 엔진 레이아웃(min-width 폴백)이 DOM 없이도 동작하게 한다. */
const stubResources = (): void => {
  const fl = FontLoader.getInstance();
  vi.spyOn(fl, "ready", "get").mockReturnValue(true);
  vi.spyOn(fl, "init").mockResolvedValue([]);
  vi.spyOn(fl, "getParsedFont").mockReturnValue(null);
  vi.spyOn(fl, "getFontFamily").mockReturnValue("sans-serif");
  const cr = ColorRegistry.getInstance();
  vi.spyOn(cr, "ready", "get").mockReturnValue(true);
  vi.spyOn(cr, "init").mockResolvedValue([]);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 100, 100),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
};

/** 마이크로태스크·매크로태스크 큐를 flush한다 (스레드 writeback은 queueMicrotask 예약). */
const flushAsync = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

const makePage = (
  id: string,
  children: FrameData[] = [],
  extra: Partial<PageData> = {},
): PageData => ({
  id,
  width: 210,
  height: 297,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: "sans-serif", fontSize: 4 },
  children,
  ...extra,
});

/** 문단을 감싸는 절대 좌표 프레임 + 단일 textFrame을 만든다 (W-3 픽스처와 동일). */
const makeTextFrame = (
  frameId: string,
  tfId: string,
  content: string,
  opts: Partial<FrameData> = {},
): FrameData => ({
  type: "frame",
  id: frameId,
  position: "absolute",
  left: 0,
  top: 0,
  width: 100,
  height: 60,
  ...opts,
  children: {
    type: "text-frame",
    id: tfId,
    content,
    column: [100],
    gap: [],
    paragraphStyle: {},
    textStyle: {},
  },
});

const baseDoc = (pages: PageData[], extra: Partial<DocumentData> = {}): DocumentData => ({
  width: 210,
  height: 297,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: "sans-serif", fontSize: 4 },
  pages,
  ...extra,
});

type Harness = {
  deps: FindReplaceSessionDeps;
  docElement: LayoutDocumentElement;
  pushSnapshot: ReturnType<typeof vi.fn>;
  ensureMounted: ReturnType<typeof vi.fn>;
};

const buildHarness = (data: DocumentData): Harness => {
  const docElement = new LayoutDocumentElement();
  // `layout()`은 isConnected일 때만 엔진 트리를 편입하므로 문서에 연결해야 한다.
  document.body.appendChild(docElement);
  docElement.data = data;
  const pushSnapshot = vi.fn();
  const ensureMounted = vi.fn();
  const deps: FindReplaceSessionDeps = {
    docElement,
    manager: docElement.editManager,
    syncPageData: () => readPageDataFlushed(docElement),
    pushSnapshot,
    navigateToFrame: vi.fn(),
    ensureMounted,
  };
  return { deps, docElement, pushSnapshot, ensureMounted };
};

/** 문서 데이터를 깊은 복제한다 (undo 복원 시 원본 보존 — writeback은 원본 객체를 in-place 변이). */
const cloneData = (data: DocumentData): DocumentData =>
  JSON.parse(JSON.stringify(data)) as DocumentData;

/** 텍스트 프레임의 plain 텍스트를 조회한다. */
const plainOf = (docElement: LayoutDocumentElement, tfId: string): string =>
  docElement.querySelector<LayoutTextFrameElement>(`#${CSS.escape(tfId)}`)?.engine?.plainText ?? "";

/** 스토리 content(문자열 또는 런 배열)를 plain 텍스트로 평탄화한다. */
const storyContent = (docElement: LayoutDocumentElement, index = 0): string => {
  const content = docElement.engine?.data.stories?.[index]?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((item) => (typeof item === "string" ? item : item.content)).join("");
  }
  return "";
};

/** 첫 페이지 첫 프레임의 text-frame content를 plain 텍스트로 평탄화한다. */
const firstTextPlain = (data: DocumentData): string => {
  const frame = data.pages?.[0]?.children?.[0];
  const child = frame && frame.type === "frame" ? frame.children : undefined;
  if (child === undefined || Array.isArray(child) || child.type !== "text-frame") return "";
  const content = child.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((item) => (typeof item === "string" ? item : item.content)).join("");
  }
  return "";
};

/** 2페이지에 걸친 스레드 스토리 — head(tf-a, 1줄)에서 tail(tf-b)로 오버플로한다. */
const threadStoryText = "cat " + "word ".repeat(50) + "cat";

const threadDoc = (): DocumentData => {
  const stories: StoryData[] = [
    { id: "story-1", textFrameIds: ["tf-a", "tf-b"], content: threadStoryText },
  ];
  return baseDoc(
    [
      makePage("p1", [makeTextFrame("frame-a", "tf-a", "", { width: 80, height: 6 })]),
      makePage("p2", [makeTextFrame("frame-b", "tf-b", "", { width: 80, height: 100 })]),
    ],
    { stories },
  );
};

beforeEach(() => {
  stubResources();
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("find-replace-session", () => {
  it("runFindText finds solo + thread + table-cell matches end-to-end", () => {
    const tableFrame: FrameData = {
      type: "frame",
      id: "table-container",
      position: "absolute",
      left: 0,
      top: 70,
      width: 120,
      height: 80,
      children: {
        type: "table",
        colWidths: [120],
        children: [
          {
            type: "tr",
            height: 80,
            children: [
              { type: "td", id: "cell", children: [makeTextFrame("cell-frame", "cell-tf", "cell apple cell")] },
            ],
          },
        ],
      },
    };
    const doc = baseDoc(
      [
        makePage("p1", [
          makeTextFrame("f-solo", "tf-solo", "apple banana"),
          tableFrame,
          makeTextFrame("frame-a", "tf-a", "", { width: 80, height: 6, top: 150 }),
        ]),
        makePage("p2", [makeTextFrame("frame-b", "tf-b", "", { width: 80, height: 100 })]),
      ],
      {
        stories: [
          { id: "story-1", textFrameIds: ["tf-a", "tf-b"], content: threadStoryText },
        ],
      },
    );
    const { deps } = buildHarness(doc);

    // solo + table-cell
    const apple = runFindText(deps, { query: "apple" });
    expect(apple.map((m) => m.frameId)).toEqual(["tf-solo", "cell-tf"]);
    expect(apple.every((m) => m.storyId === undefined)).toBe(true);
    expect(apple[1]).toMatchObject({ pageId: "p1", start: 5, end: 10, text: "apple" });

    // thread — storyId 채움 + head/tail 귀속
    const cat = runFindText(deps, { query: "cat" });
    expect(cat).toHaveLength(2);
    expect(cat.every((m) => m.storyId === "story-1")).toBe(true);
    expect(cat[0]).toMatchObject({ frameId: "tf-a", pageId: "p1", start: 0 });
    expect(cat[1]).toMatchObject({ frameId: "tf-b", pageId: "p2" });
    expect(cat[1]!.text).toBe("cat");
  });

  it("single replace reflects content + pushes exactly one snapshot with the replaced content", () => {
    const { deps, docElement, pushSnapshot } = buildHarness(
      baseDoc([makePage("p1", [makeTextFrame("f1", "tf1", "hello world")])]),
    );

    const matches = runFindText(deps, { query: "hello" });
    expect(matches).toHaveLength(1);

    const result = replaceMatch(deps, matches[0]!, "hi", { query: "hello" });

    expect(result.replaced).toBe(true);
    expect(pushSnapshot).toHaveBeenCalledTimes(1);
    const [snapshotData, meta] = pushSnapshot.mock.calls[0] as [
      DocumentData,
      { actor?: string; label?: string },
    ];
    expect(meta).toEqual({ actor: "find-replace", label: "바꾸기" });
    expect(firstTextPlain(snapshotData)).toBe("hi world");
    expect(plainOf(docElement, "tf1")).toBe("hi world");
  });

  it("replace-all (same frame, 3 matches) replaces all + one snapshot + nextMatches empty", () => {
    const { deps, pushSnapshot } = buildHarness(
      baseDoc([makePage("p1", [makeTextFrame("f1", "tf1", "aaa bbb aaa ccc aaa")])]),
    );

    const matches = runFindText(deps, { query: "aaa" });
    expect(matches).toHaveLength(3);

    const result = replaceAllMatches(deps, matches, "X", { query: "aaa" });

    expect(result.replacedCount).toBe(3);
    expect(pushSnapshot).toHaveBeenCalledTimes(1);
    expect(pushSnapshot.mock.calls[0]![1]).toEqual({ actor: "find-replace", label: "모두 바꾸기" });
    expect(result.nextMatches).toHaveLength(0);
    expect(plainOf(deps.docElement, "tf1")).toBe("X bbb X ccc X");
  });

  it("reverse integrity: two non-overlapping matches in one frame both replaced", () => {
    const { deps, docElement } = buildHarness(
      baseDoc([makePage("p1", [makeTextFrame("f1", "tf1", "aa aa")])]),
    );

    const matches = runFindText(deps, { query: "aa" });
    expect(matches.map((m) => [m.start, m.end])).toEqual([
      [0, 2],
      [3, 5],
    ]);

    const result = replaceAllMatches(deps, matches, "bb", { query: "aa" });

    expect(result.replacedCount).toBe(2);
    expect(plainOf(docElement, "tf1")).toBe("bb bb");
    expect(result.nextMatches).toHaveLength(0);
  });

  it("lock exclusion end-to-end: locked frame never appears in results", () => {
    const { deps } = buildHarness(
      baseDoc([
        makePage("p1", [
          makeTextFrame("f-open", "tf-open", "open apple"),
          makeTextFrame("f-locked", "tf-locked", "locked apple", { left: 0, top: 70, lock: true }),
        ]),
      ]),
    );

    const matches = runFindText(deps, { query: "apple" });
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ frameId: "tf-open" });

    const result = replaceAllMatches(deps, matches, "pear", { query: "apple" });
    expect(result.replacedCount).toBe(1);
    expect(plainOf(deps.docElement, "tf-open")).toBe("open pear");
    expect(plainOf(deps.docElement, "tf-locked")).toBe("locked apple");
  });

  it("thread single replace on the 2nd frame reflects story + undo restores original", async () => {
    const { deps, docElement, pushSnapshot } = buildHarness(threadDoc());
    const before = cloneData(docElement.data);

    const matches = runFindText(deps, { query: "cat" });
    const onTail = matches.find((m) => m.frameId === "tf-b");
    expect(onTail).toBeDefined();

    const result = replaceMatch(deps, onTail!, "DOG", { query: "cat" });
    expect(result.replaced).toBe(true);
    expect(pushSnapshot).toHaveBeenCalledTimes(1);

    // 스레드 writeback은 microtask 예약 — flush 후 story content 반영 확인.
    await flushAsync();
    expect(storyContent(docElement)).toBe("cat " + "word ".repeat(50) + "DOG");

    // undo — pre-replace 스냅샷 복원 시 원문 복원.
    docElement.data = before;
    expect(storyContent(docElement)).toBe(threadStoryText);
  });

  it("focus defense: replace blurs the focused frame first and still commits", () => {
    const { deps, docElement } = buildHarness(
      baseDoc([makePage("p1", [makeTextFrame("f1", "tf1", "hello world")])]),
    );

    const matches = runFindText(deps, { query: "hello" });
    const tfEl = docElement.querySelector<LayoutTextFrameElement>("#tf1");
    expect(tfEl).not.toBeNull();

    // 강제 포커스 상태 시뮬레이션 — replaceMatch가 blur를 선행해야 한다.
    vi.spyOn(deps.manager, "focusedTextFrame", "get").mockReturnValue(tfEl);
    const blurSpy = vi.spyOn(deps.manager, "blurTextFrame");

    const result = replaceMatch(deps, matches[0]!, "hi", { query: "hello" });

    expect(blurSpy).toHaveBeenCalledTimes(1);
    expect(result.replaced).toBe(true);
    expect(plainOf(docElement, "tf1")).toBe("hi world");
  });

  it("offset shift (D-15): 4→2 char replacement keeps the next match pointing at the correct occurrence", () => {
    const { deps, docElement } = buildHarness(
      baseDoc([makePage("p1", [makeTextFrame("f1", "tf1", "가나다라 가나다라")])]),
    );

    const matches = runFindText(deps, { query: "가나다라" });
    expect(matches.map((m) => [m.start, m.end])).toEqual([
      [0, 4],
      [5, 9],
    ]);

    const result = replaceMatch(deps, matches[0]!, "XY", { query: "가나다라" });

    expect(result.replaced).toBe(true);
    expect(result.nextMatches).toHaveLength(1);
    expect(result.nextMatches[0]).toMatchObject({ start: 3, end: 7, text: "가나다라" });

    // 후속 매치도 정상 치환된다.
    const second = replaceMatch(deps, result.nextMatches[0]!, "ZW", { query: "가나다라" });
    expect(second.replaced).toBe(true);
    expect(plainOf(docElement, "tf1")).toBe("XY ZW");
  });

  it("thread cross-frame replace-all (D-9): one group, one commit, no stale-offset corruption", async () => {
    const { deps, docElement, pushSnapshot } = buildHarness(threadDoc());

    const matches = runFindText(deps, { query: "cat" });
    expect(matches).toHaveLength(2);
    expect(matches[0]!.frameId).toBe("tf-a");
    expect(matches[1]!.frameId).toBe("tf-b");

    const result = replaceAllMatches(deps, matches, "DOG", { query: "cat" });

    expect(result.replacedCount).toBe(2);
    expect(pushSnapshot).toHaveBeenCalledTimes(1);

    await flushAsync();
    expect(storyContent(docElement)).toBe("DOG " + "word ".repeat(50) + "DOG");
    // 재검색 결과에는 "cat"이 남지 않는다.
    expect(result.nextMatches.every((m) => m.text !== "cat")).toBe(true);
  });

  it("replacement containing query: replace-all does not multiply", () => {
    const { deps, docElement } = buildHarness(
      baseDoc([makePage("p1", [makeTextFrame("f1", "tf1", "aa aa")])]),
    );

    const matches = runFindText(deps, { query: "aa" });
    expect(matches).toHaveLength(2);

    const result = replaceAllMatches(deps, matches, "aaa", { query: "aa" });

    expect(result.replacedCount).toBe(2);
    expect(plainOf(docElement, "tf1")).toBe("aaa aaa");
  });

  it("parked page match: ensureMounted invoked and commit lands after unpark", () => {
    const { deps, docElement, ensureMounted } = buildHarness(
      baseDoc([
        makePage("p1", [makeTextFrame("f1", "tf1", "hello")]),
        makePage("p2", [makeTextFrame("f2", "tf2", "apple banana")]),
      ]),
    );

    // page-2를 park(가상화 unmount)한다 — 엔진은 parked 페이지를 계속 소유한다.
    const placeholder = docElement.parkPage("p2");
    expect(placeholder).not.toBeNull();

    const matches = runFindText(deps, { query: "apple" });
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ pageId: "p2", frameId: "tf2" });

    // ensureMounted는 parked 페이지를 unpark해 커밋 앵커를 마운트한다.
    ensureMounted.mockImplementation((pageId: string) => {
      docElement.unparkPage(pageId);
    });

    const result = replaceMatch(deps, matches[0]!, "orange", { query: "apple" });

    expect(ensureMounted).toHaveBeenCalledWith("p2");
    expect(result.replaced).toBe(true);
    expect(plainOf(docElement, "tf2")).toBe("orange banana");
    expect(runFindText(deps, { query: "orange" })).toHaveLength(1);
  });

  it("applyHighlights clears stale highlight layers on pages that no longer have matches", () => {
    const { deps, docElement } = buildHarness(
      baseDoc([
        makePage("p1", [makeTextFrame("f1", "tf1", "apple")]),
        makePage("p2", [makeTextFrame("f2", "tf2", "banana")]),
      ]),
    );

    const apple = runFindText(deps, { query: "apple" });
    applyHighlights(deps, apple, 0);
    const p1El = docElement.querySelector("#p1")!;
    expect(p1El.shadowRoot?.querySelector("svg[data-text-highlights]")).not.toBeNull();

    // 검색어가 p2 매치로 변경되면 p1의 기존 하이라이트 레이어는 제거되어야 한다.
    const banana = runFindText(deps, { query: "banana" });
    applyHighlights(deps, banana, 0);
    expect(p1El.shadowRoot?.querySelector("svg[data-text-highlights]")).toBeNull();
    const p2El = docElement.querySelector("#p2")!;
    expect(p2El.shadowRoot?.querySelector("svg[data-text-highlights]")).not.toBeNull();

    // 빈 매치 목록으로 applyHighlights 호출 시 모든 페이지의 하이라이트가 제거된다.
    applyHighlights(deps, [], -1);
    expect(p2El.shadowRoot?.querySelector("svg[data-text-highlights]")).toBeNull();
  });

  const noteDoc = (): DocumentData => {
    const stories: StoryData[] = [
      { id: "s1", textFrameIds: ["tf1"], content: ["본문 ", { content: "1", footnoteId: "fn-1" }] },
    ];
    return baseDoc(
      [makePage("p1", [makeTextFrame("f1", "tf1", "", { width: 80, height: 60 })])],
      {
        stories,
        footnotes: [{ id: "fn-1", content: "apple pie apple" }],
        footnoteOptions: { ...DEFAULT_FOOTNOTE_OPTIONS, spanFootnotesAcrossColumns: false },
      },
    );
  };

  it("footnote replace: noteId match routes through engine record + one snapshot", () => {
    const { deps, pushSnapshot } = buildHarness(noteDoc());

    const matches = runFindText(deps, { query: "apple" });
    expect(matches).toHaveLength(2);
    expect(matches.every((m) => m.noteId === "fn-1")).toBe(true);

    const result = replaceMatch(deps, matches[0]!, "pear", { query: "apple" });
    expect(result.replaced).toBe(true);
    expect(pushSnapshot).toHaveBeenCalledTimes(1);

    const after = runFindText(deps, { query: "pear" });
    expect(after).toHaveLength(1);
    expect(after[0]!.noteId).toBe("fn-1");
  });

  it("footnote replace-all: two matches in one note replaced + one snapshot", () => {
    const { deps, pushSnapshot } = buildHarness(noteDoc());

    const matches = runFindText(deps, { query: "apple" });
    const result = replaceAllMatches(deps, matches, "pear", { query: "apple" });

    expect(result.replacedCount).toBe(2);
    expect(pushSnapshot).toHaveBeenCalledTimes(1);
    expect(runFindText(deps, { query: "apple" })).toHaveLength(0);
    expect(runFindText(deps, { query: "pear" })).toHaveLength(2);
  });
});
