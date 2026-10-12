# 지면 편집기 속성 패널 (InDesign 스타일 우측 패널)

> LayoutEditor의 속성 설정 UI를 상/하단 툴바에서 **InDesign 스타일 우측 속성 패널**로 전환한 설계·구현 문서.
> 전환의 근거가 된 **InDesign 21.5 리서치** 결과, 설계 결정, 구현 내역, env 스위칭 방법을 정리한다.

---

## 1. 배경 및 목표

- 기존: 각종 요소(프레임/텍스트/이미지/표) 속성을 **상단 툴바(`EditorToolbar`) + 하단 바(`EditorBottomBar`)**에서 설정.
- 목표: 최신 InDesign(21.5)처럼 **우측 속성 패널**에서 컨텍스트 감지형으로 설정.
- 전제: 툴바 방식과 패널 방식을 **env로 전환 가능**하게 하되, 기본값은 패널.

---

## 2. InDesign 21.5 리서치 결과

### 2.1 핵심 결론 — InDesign은 이미 오래전부터 우측 패널 방식

InDesign은 속성 설정 UI를 **3중 구조**로 운영한다.

| 구성                     | 위치     | 설명                                                             |
| ------------------------ | -------- | ---------------------------------------------------------------- |
| **Properties 패널**          | 우측     | 컨텍스트 감지형 패널. CC 2019(2018)부터 기본 워크스페이스의 주 속성 수단 |
| **Control 패널**             | 상단     | 전통적 "카멜레온" 툴바. **2018년부터 기본 워크스페이스에서 제거됨**    |
| **Contextual Task Bar**      | 플로팅   | v20(2025) 신규. 선택에 따른 핵심 액션 표시                         |

**중요**: 최신 기본 워크스페이스(Essentials)에는 **상/하단 툴바가 없다**. Control 패널은 `Window > Control`로 옵트인해야 나타난다. Properties 패널(우측)이 Control 패널(상단)을 **대체**했다.

### 2.2 Properties 패널의 구조

- **컨텍스트 감지**: 선택 대상에 따라 표시 섹션이 완전히 바뀐다.
  - 객체 미선택 → 페이지/눈금자/그리드/가이드/스냅 등 문서 컨트롤
  - 프레임 선택 → Transform + Appearance
  - 텍스트 선택 → + Character/Paragraph
  - 이미지 선택 → + Text Wrap/Fitting
- **두 종류의 컨트롤 세트**:
  - 변환·모양 컨트롤(Width/Height/Fill/Stroke/Opacity) — 항상
  - 동적 컨트롤(선택 내용에 따라) — 추가
- **섹션 순서**(상→하): Transform → Appearance → 동적 섹션(Character/Paragraph/Text Wrap 등) → **Arrange(하단)**

### 2.3 편집 기능(undo/redo·삭제·z-index·반전)의 배치

| 기능          | InDesign 기본 화면에서의 위치                                |
| ------------- | ------------------------------------------------------------ |
| undo/redo     | **키보드 + Edit 메뉴만** (툴바 버튼 없음)                     |
| 삭제          | Delete 키 + 우클릭 컨텍스트 메뉴                              |
| z-index(정렬) | **우측 Properties 패널의 Arrange 버튼**                       |
| 반전(flip)    | Control 패널(상단) / Transform 패널 메뉴 (기본 워크스페이스에선 우측으로 흡수) |

- undo/redo/삭제는 툴바 버튼이 아닌 **키보드·메뉴 전용**으로 취급해 화면 공간을 절약한다.
- z-index(정렬)은 유일하게 우측 Properties 패널에 들어간다.

---

## 3. 설계 결정

### 3.1 툴바 ↔ 패널 전환 (env 스위칭)

- `VITE_EDITOR_PROPERTY_TYPE` env로 결정. 기본값 `panel`.
- `panel`: 우측 속성 패널 + 좌측 undo/redo/삭제 (상/하단 툴바 제거)
- `toolbar`: 기존 상/하단 툴바 (레거시, 회귀 없음)

### 3.2 콘텐츠 라이브러리와의 공존 — 탭 통합

우측에 이미 콘텐츠 라이브러리(`EditorSidebar` — 기사/화상/패턴/광고)가 있고, 내부가 마스터-디테일 상하 구조로 꽉 차 있어 상하 스택은 불가. 따라서 **"속성" 탭을 추가**하는 방식 채택.

### 3.3 섹션 구조 및 순서 (InDesign 참고)

| 순서 | 섹션       | 컨트롤                                                          | 노출 조건       |
| ---- | ---------- | --------------------------------------------------------------- | --------------- |
| —    | **문서**   | 문서 크기 · 단 설정 · 문서설정 버튼                               | 선택 없음       |
| 1    | 문자       | 글꼴·크기·굵기·스타일·글자색·자간·장평·스페이스 + 스타일 프리셋    | 텍스트 프레임   |
| 2    | 단락       | 좌우정렬·상하정렬·행간·들여쓰기                                  | 텍스트 프레임   |
| 3    | 이미지     | 맞춤(objectFit)·위치·크기·오버랩                                 | 이미지 프레임   |
| 4    | 표         | 행/열 삽입·삭제·병합/분할·균등·테두리·대각선                      | 표 선택         |
| 5    | 변환       | 위치기준(정적/절대)·X/Y/W/H·좌우반전                             | 프레임 선택     |
| 6    | 모양       | 배경(색상·투명도)·테두리(4면/전체/지움·스타일·색상·굵기)          | 프레임 선택     |
| 7    | 여백       | 위·오른쪽·아래·왼쪽                                              | 프레임 선택     |
| 8    | 정렬       | 맨앞으로·앞으로·뒤로·맨뒤로 (z-index)                            | 프레임 선택     |

- 각 섹션은 **Collapsible**(접이식). "변환"은 기본 펼침, "정렬"은 하단.
- 컨텍스트 섹션(문자/단락/이미지/표)은 선택 유형에 따라 동적 표시.

### 3.4 자동 전환

- 패널 모드에서 요소 **새로 선택(선택 0 → N) 시** 사이드바가 "속성" 탭으로 자동 전환.
- 기존 콘텐츠 탭을 보다가 요소를 선택하면 속성으로 넘어간다.

### 3.5 각 패널 독립성

- 콘텐츠 패널(기사/화상/패턴/광고)은 각자 **데이터·필터·CRUD를 독립 보유**.
- 공유는 제네릭 UI 프리미티브(`SplitPaneBar`, `ToggleGroup` 등)에 한정.
- 외부 조건 주입(`pageInfo` + `initialEditorMetadata` → `filters` prop) 경로는 무변경.

---

## 4. 구현 내역

### 4.1 콘텐츠 패널 정비 (선행 작업)

기존 콘텐츠 패널의 "주먹구구" 문제를 정리.

| 문제                              | 수정                                                    |
| --------------------------------- | ------------------------------------------------------- |
| `VerticalResizer` 4개 파일 중복    | `@publix/ui`의 `SplitPaneBar`에 `orientation="vertical"` 추가 → 단일화 |
| 필터 `<Tabs>`를 세그먼트 컨트롤로 오용 | shadcn 표준 `ToggleGroup`/`ToggleGroupItem`으로 교체      |
| `border-3`(무효 클래스), raw `<button>` | shadcn `Button` + 유효 border 클래스                    |
| `max-w-20!` important 남용, `data-active:*` 오버라이드 | 표준 `TabsList variant="line"`                          |

### 4.2 파일 구조

```
apps/layout-ui/src/
├── components/editor/pane/
│   ├── property/                    # NEW — 속성 패널
│   │   ├── property-pane.tsx        #   메인 (옵션 fetch · 브러시 상태 · 섹션 조합 · 문서 상태 분기)
│   │   ├── property-section.tsx     #   Collapsible 섹션 프리미티브
│   │   ├── character-section.tsx    #   문자
│   │   ├── paragraph-section.tsx    #   단락
│   │   ├── image-section.tsx        #   이미지
│   │   ├── table-section.tsx        #   표
│   │   └── index.ts
│   └── editor-sidebar.tsx           # "속성" 탭 + switchTab() imperative 핸들
├── lib/editor-property-type.ts      # NEW — getEditorPropertyType()
├── lib/editor-metadata.ts           # SidebarTab에 'property' 추가
├── vite-env.d.ts                    # VITE_EDITOR_PROPERTY_TYPE 타입
└── components/editor/
    ├── layout-editor.tsx            # panel/toolbar 분기 + PropertyPane 배선 + 자동 전환
    └── editor-mode-toolbar.tsx      # 패널 모드에서 undo/redo/삭제 버튼

packages/ui/src/components/ui/split-pane-bar.tsx  # orientation(horizontal|vertical) 추가
```

### 4.3 env 설정

`.env`:

```ini
# panel   — 우측 "속성" 패널 (InDesign 스타일, 기본)
# toolbar — 상/하단 툴바 (레거시)
VITE_EDITOR_PROPERTY_TYPE=panel
```

`getEditorPropertyType()`은 `'toolbar'` 외의 값(미설정 포함)을 모두 `'panel'`로 간주한다.

---

## 5. 향후 작업

- [ ] **시각 검증** — `tsc` 타입 검증만 통과. dev 서버에서 실제 렌더링(섹션 접기/펼침, 좁은 폭 배치, ToggleGroup/IconCombo 등 Base UI 컴포넌트) 확인 필요.
- [ ] **AI 맞춤 토글** — 기존 하단바의 `aiFitMode` 토글이 패널 모드에 아직 미이전.
- [ ] **스타일 프리셋 매칭** — `CharacterSection`은 텍스트만 매칭(원본은 텍스트+단락 매칭). 단락 분리로 인한 단순화.
