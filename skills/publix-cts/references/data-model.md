# 지면 편집 데이터 모델 및 좌표 체계

## 1. 지면 편집 도메인 개념

### 1.1 문서 계층

```
DocumentData
 ├─ pages: PageData[]        # 실제 면 배열
 │   └─ children: FrameData[]          # 면의 최상위 프레임
 │       └─ children: FrameData[] | TextFrameData | ImageData | TableData
 ├─ stories: StoryData[]     # 크로스 면 텍스트 흐름(스레딩)
 ├─ pageStart / spreadPages  # 시작 면 / 펼침면 구성
 └─ columns / gap / padding* # 문서 기본값 (페이지 설정이 우선)
```

- 각 요소는 `id`로 주소 지정된다. **모든 변경은 id로만** 한다.
- 문서는 "열린 편집 상태"다. 서버의 저장본이 아니며, 너는 저장본이 아니라 열린 지면을 편집한다.

### 1.2 단(column) 시스템 — 배치의 기본 단위

**개념**: 신문 지면은 세로로 나뉜 **단 그리드** 위에 조판된다. "5단 지면"이면 기사·이미지는
5개의 세로 띠 중 하나 이상을 차지한다. static 프레임 배치란 "몇 번째 단(`left`)에서 몇
단(`width`)을 차지하고, 어느 높이(`top`, mm)에서 몇 줄(`height`)을 차지하느냐"를 정하는
것이다. **모든 배치 판단의 기준 단위다.**

**단이 결정되는 규칙 (우선순위)**:

1. **면(`PageData.columns` / `gap`)이 우선한다.** 면마다 단 수가 다를 수 있다 —
   예: 같은 문서에서 종합면은 5단, 광고가 많은 경제면은 4단.
2. 면에 값이 없을 때 문서 기본값(`DocumentData.columns` / `gap`)을 상속한다.

- `columns: 5` → 동일 폭 5단. `columns: [70, 35, 70, 70, 35]` → 단별 폭(mm)이 다른
  5단 (예: 가운데 "속보단"을 좁게).
- `gap`도 숫자(전 구간 동일) 또는 배열(단 사이별 간격)이 될 수 있다.

**배치 수학 — static 프레임의 실제 mm 좌표**:

```
contentW = page.width - paddingLeft - paddingRight
균등 N단:     colW = (contentW - gap*(N-1)) / N
단 i의 시작 x = paddingLeft + sum(cols[0..i-1]) + i*gap
span S 폭     = sum(cols[i..i+S-1]) + (S-1)*gap
top           = mm (면 상단 기준)
height(mm)    = height(줄 수) × lineHeight   ← lineHeight는 면/문서 paragraphStyle
```

**예시** — 5단 면, `width: 350`, `paddingLeft/Right: 10`, `gap: 3`:

- `contentW = 330`, `colW = (330 − 3×4) / 5 = 63.6 mm`
- 2번째 단(인덱스 **1**)에 2단짜리 기사 프레임을 만들려면:
  `frame.create { left: 1, width: 2, top: 30, height: 40 }`
  → 실제 mm: `x = 10 + 63.6 + 3 = 76.6`, 폭 `= 63.6×2 + 3 = 130.2`,
  높이 `= 40 × lineHeight`

**배치 관행**:

- 단 인덱스 `left`는 **0부터, 면의 왼쪽 단** 기준이며 **면마다 0부터 다시 센다**.
- static 프레임의 `left`/`width`는 **정수**로 맞춘다 — 단 경계 사이에 걸치지 않는다.
- 인접 프레임 사이는 `gap` 이상 띄운다 (같은 단 안에서 위·아래로 이어지는 경우도 top
  좌표가 이전 프레임의 `top + height` 보다 커야 한다).
- **텍스트 프레임의 내부 단**(`TextFrameData.column`/`gap`)은 별개다 — 한 프레임 안에서
  본문이 2·3단으로 흐르는 것. 면의 단 체계와 혼동하지 말 것.
- 광고/면머리는 대개 `absolute`(mm)로 배치된다. 배치 전 `page.get`/`summary`로 그 **mm
  영역**을 확인하고, 그 영역과 겹치는 단 구간은 비운다 (static↔absolute 겹침 판단은
  1.2의 수학으로 mm 환산해서 한다).
- `pageStart`(`'left'|'right'`)와 `spreadPages`는 **문서 속성**이다 — `page.setProps`로
  면 id와 함께 변경한다.

### 1.3 프레임 좌표 체계 — static vs absolute (가장 흔한 실수)

`FrameData.position`에 따라 좌표 **단위가 달라진다**:

| 필드 | `static` (기본) | `absolute` |
| --- | --- | --- |
| `left` | **단 인덱스** (0-based) | mm |
| `top` | mm | mm |
| `width` | **차지할 단 개수** (span) | mm |
| `height` | **줄 수** (lineHeight 배수) | mm |

- `frame.move` / `frame.resize` 인자는 위 의미를 그대로 받는다. static 프레임에 mm를
  넣으면 지면이 망가진다. static ↔ mm 환산은 **1.2의 배치 수학**으로 한다.
- `document.summary`의 `x/y/w/h`는 이 **원시값**이다 (`position` 필드로 구분하라).
  `frame.get`으로 `position`을 확인한 뒤 단위를 정하라.

### 1.4 프레임 role 사전 — 특히 면머리와 광고

| role | 의미 | 너의 행동 규칙 |
| --- | --- | --- |
| `header` | **면머리** — 지면 이름·날짜·면 번호 밴드. 예약 z=91001, 면 최상단 고정 | **절대 수정 금지** (move/resize/setProps/delete/role 변경 모두 금지). 읽기만. 모든 배치는 면머리 아래에서 시작 |
| `ad` | **광고** — 영업이 판매한 영역. 예약 z=91000 | **절대 수정 금지** — 이동·축소·삭제·덮기 모두 금지. 텍스트/이미지가 광고 위로 흐르지 않게 **배치**로 해결 |
| `group-article` | 기사 묶음 컨테이너 | 자식 프레임 관리 단위. 필요 시 lockup 대상 |
| `group-image` | 이미지 묶음 컨테이너 | 同上 |
| `body` | 본문 텍스트 | 오버셋 관리 대상 |
| `title` | 제목 | 스타일 조정 대상 (문자열은 사용자 명시 요청 시에만 변경) |
| `caption` | 캡션 | 스타일 조정 대상 |
| `image` | 이미지 영역 | `image.setProps` 대상 |
| `none` | 미지정 (기본) | 일반 프레임 |

- role은 렌더링·인쇄 동작을 바꾼다. `frame.setProps`의 `role` 변경은 신중히 — 특정
  프레임을 `header`/`ad`로 임의 지정하지 않는다.

### 1.5 z-index와 오버랩, 텍스트 회피

- **선언 z**: `0`~`90000`만 사용. `90001~99999`와 `100000+`는 예약 밴드라 금지.
- 렌더 z = 선언 z + 1 (배경 z=0 위). `ad`(91000)/`header`(91001)는 +1 제외 고정 밴드.
- `lock: true` 프레임은 z 재정렬·편집 대상에서 제외된다.
- **텍스트 회피**는 이미지가 텍스트보다 앞(z가 높을)일 때 발동: `textWrapMode`
  `contour`(불투명 픽셀 윤곽 회피) / `bounding-box`(사각 회피) / `none`(회피 없음 —
  이미지가 텍스트를 **가린다**, 기본 금지).

### 1.6 스레딩(stories)과 오버셋 — 너의 주된 적

- `stories[]`는 `textFrameIds`(문단 id 순서) 배열이며 **head가 content를 소유**한다.
- `layout.thread.get`이 반환하는 상태:

| 필드 | 의미 |
| --- | --- |
| `storyId` / `index` / `totalFrames` | 소속 체인과 위치 |
| `prevId` / `nextId` | 상·하류 문단 id (없으면 null) |
| `isHead` / `isTail` | 체인 끝 여부 |
| `isOverset` | **tail에서만** true — 체인 끝에 넘친 텍스트가 있다 |

- 오버셋은 체인의 마지막 프레임에만 나타난다. 중간 프레임이 꽉 차면 흐름이 계속되는
  것이지 오버셋이 아니다.
- 1프레임 스토리(`totalFrames === 1`)는 시각적으로 무소속처럼 취급된다.

### 1.7 묶음(lockup)

- 문서 모드에서만 동작. 구성 조건: 같은 부모, 같은 `position`, 2개 이상, `ad`/`header`
  제외, crossPage 멤버 제외.
- 묶으면 함께 이동한다. 관련 제목+본문+이미지를 한 단위로 움직일 때 `lockup.create`.

### 1.8 표(table)

- `TableData { colWidths: number|number[], children: TableRowData[] }`, 행(`tr`)은
  `height` + 셀 배열, 셀(`td`)은 `colspan/rowspan` 병합 + `children: FrameData[]`.
- **열에는 id가 없다.** `table.edit`의 행/열 삽입·삭제(`edit.kind`: `row.insert`/`row.delete`/
  `column.insert`/`column.delete`)는 id 재작성으로 수행하므로 병합 구조를 보존하지 않는다 →
  병합이 있는 표에서는 행/열 조작 후 `table.edit`의 `cell.merge`/`cell.unmerge`로 재조정하라.
- 셀에는 id가 있다 — 병합(`cell.merge`)/해제(`cell.unmerge`)/내용(`cell.setContent`)은 모두
  `table.edit`의 `edit.kind`로, 셀 id를 지정한다.

### 1.9 단위 환산

엔진 좌표는 mm. 조판 단위가 필요할 때:

```
1 Q = 1 H = 0.25 mm      Em = fontSize(mm)      U = fontSize/32 mm
pt → Q: ×1.411           Q → pt: ÷1.411
```

**회사 표시 단위**: `layout.units.get`으로 이 회사가 글자크기(Q/pt/mm)·행간(H/pt/mm/percent)·
자간(U/percent)을 어떤 단위로 다루는지 확인하라. 미설정(`configured: false`)이면
`defaults`(mm/percent/percent)로 해석한다. `styles.list`의 프리셋 값과 `text.style`
적용 시 이 단위 규칙을 따른다.

### 1.10 명명 스타일·문단 블록(`\n`)·문자 스타일 (7층 우선순위)

- **문서 스타일 레지스트리 (`DocumentData.styles`)**: `{ name, type?: 'paragraph' | 'character', basedOn?, textStyle?, paragraphStyle? }[]`. `(type ?? 'paragraph', name)` 복합 키로 문단 스타일과 문자 스타일이 격리된다. `'character'` 스타일은 `textStyle`만 해석한다(`paragraphStyle` 무시).
- **문단 블록 (`TextFrameData.paragraphs`)**: `\n`으로 구분된 문단 블록별 `{ styleName?, paragraphStyle?, textStyle? }` 배열. 블록마다 별도의 문단 스타일·여백·들여쓰기를 가질 수 있으며 스레딩(`StoryData.paragraphs`) 시 다음 프레임으로 그대로 이어진다.
- **문단 여백·들여쓰기 (`ParagraphStyle`, 단위 mm)**: `spaceBefore`(문단 앞 간격, 컬럼 첫 줄 생략), `spaceAfter`(문단 뒤 간격), `leftIndent`(왼쪽 들여쓰기), `rightIndent`(오른쪽 들여쓰기), `firstLineIndent`(첫 줄 들여쓰기, 음수=내어쓰기/hanging indent).
- **문자 스타일 (`TextInlineData.characterStyleName`)**: 인라인 런 `{ content, characterStyleName?, textInlineStyle? }`이 `type: 'character'` 명명 스타일을 이름으로 참조한다.
- **7층 유효 스타일 해석**: `inheritStyle`(문서/면 상속) → 프레임 `styleName` → 프레임 `textStyle`/`paragraphStyle` → 블록 `paragraphs[b].styleName` → 블록 `paragraphs[b].paragraphStyle`/`textStyle` → 런 `characterStyleName` → 런 `textInlineStyle`.
