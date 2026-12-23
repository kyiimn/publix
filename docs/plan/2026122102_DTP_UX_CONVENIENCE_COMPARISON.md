# publix 웹DTP — 상용 웹 DTP 솔루션 대비 사용자 편의성 비교 분석 보고서

> **작성일:** 2026-12-21
> **분석 대상:** 현재 구현된 publix 웹DTP(관리 화면 + 출판물 생성 프로세스) vs. 상용 웹 DTP/출판 플랫폼
> **목적:** "사용자 편의성(UX)" 관점에서 현재 구현물이 상용 솔루션과 무엇이 같고 무엇이 다른지를 항목별로 정밀 비교한다.
> **근거 문서:** `2026121602_DTP_ARCHITECTURE_DESIGN.md`(도메인), `2026121801_DTP_IMPLEMENTATION_PLAN.md`(구현), `2026112301_DTP_INDESIGN_GAP_ANALYSIS.md`(엔진 기능 갭), `apps/dtp/{system,layout}` 실코드, `e2e/dtp/`(E2E 시나리오 1~7), 상용 제품 공식 문서/도움말(인라인 링크).

---

## 1. 요약 — 한눈에 보는 결론

| 관점 | publix 웹DTP (현재 구현) | 상용 웹 DTP 벤치마크 | 편의성 격차 |
| :--- | :--- | :--- | :--- |
| **온보딩/부트스트랩** | IP 화이트리스트 관리 콘솔에서 회사→기본 계정 2단계 | Canva 즉시 가입 / Blurb·Book Bolt 가이드 온보딩 | **낮음(기능상 완결, 친절도 낮음)** |
| **출판물 생성** | `출판물(Title) → 발행본(Edition) → 문서(Document)` 3계층 테이블+모달, 템플릿·마법사 없음 | 템플릿 인스턴스화(Fabasoft/WoodWing)·Magic Design(Canva)·Interior Wizard(Book Bolt) | **큰 격차(최대 취약점)** |
| **편집 기능 깊이** | InDesign급: 마스터·문단/문자 스타일·스레딩·표·TOC/색인/상호참조·찾기/바꾸기·데이터 병합·35규칙 Preflight | 엔터프라이즈급(Fabasoft/WoodWing)과 동급, 소비자급(Canva/Blurb) 상회 | **우위(차별화 지점)** |
| **협업** | WS 실시간 편집 + 문서 잠금 TTL/heartbeat + MCP 에이전트 | 전문 인쇄 DTP는 거의 전부 체크아웃+태스크(비실시간) | **우위** |
| **검토/승인** | 5단계 상태 + 5역할 + ALLOW/DENY | WoodWing/Quark/Fabasoft 상태-권한 연동 | **동급(구조는 우수, UI 친절도 부족)** |
| **DAM/에셋** | 불변 버전(원본/프록시) + `isOutdated` 드리프트 + 하이브리드 스코프 | vjoon seven·Fabasoft DAM·Canva Brand Kit | **동급 이상(불변성은 강점)** |
| **출력/내보내기** | 비동기 `OutputJob`(202→진행률→다운로드) + 화면↔PDF 100% 패리티 | Quark Automation Channels·WoodWing 상태 트리거 PDF | **백엔드 우수, UX 노출 방식 개선 여지** |
| **AI 지원** | MCP 에이전트(레이아웃 Op), 생성형 AI 없음 | InDesign Firefly·WoodWing AI Assistant·Canva Magic·Mindbreeze | **큰 격차(전략적 후순위 항목)** |

**핵심 판단:** publix 웹DTP는 **"편집 엔진의 깊이"와 "협업/불변성"에서는 상용 엔터프라이즈 DTP를 능가하거나 동급**이지만, **"첫 마일(온보딩→출판물 생성)"에서 템플릿·마법사·자동 레이아웃 부재로 가장 큰 편의성 격차**를 보인다. 즉, 숙련 편집자에게는 강력하고, 신규/비숙련 사용자에게는 진입 장벽이 높은 제품이다.

---

## 2. 분석 방법론

- **"편의성"의 정의:** ① 온보딩·첫 마일의 단계 수와 인지 부담, ② 반복 작업 자동화(템플릿·마법사·자동 계산), ③ 실수 방지(불변·경고·Undo), ④ 협업·검토, ⑤ 출력까지의 마찰.
- **"단계 수"는 개념적 의사결정 지점**(클릭 수 아님)이다. 어떤 벤더도 리터럴 클릭 수를 공개하지 않으므로, 벤더 공식 문서의 흐름을 분해한 "의사결정 단계"로 표기한다.
- **신뢰도 구분:** 공식 문서의 단계별 절차가 확인된 항목은 High, 마케팅 페이지 기반은 Medium, 문서에서 확인되지 않은 것은 "미문서(assert 하지 않음)"로 명시한다.
- publix 측은 **실코드(`apps/dtp/layout`, `apps/dtp/system`)와 E2E 시나리오를 직접 확인**했으므로 추정이 아니라 구현 기준이다.

---

## 3. 현재 구현된 publix 웹DTP의 사용자 흐름 (실코드 기준)

### 3.1 부트스트랩·관리 화면

1. **시스템 관리 콘솔(`apps/dtp/system`)**: IP 화이트리스트(`/system`) 기반. 회사 목록/생성(이름+한도) → 회사별 기본 계정(ADMIN) 생성 → 회사별 부서 CRUD. 3-file 페이지(columns+dialog) 구조.
2. **업체 자가관리(`apps/dtp/layout`의 `/admin`)**: user·dept·role-assignment·title·edition·document·font·color·unit·output-preset·output-job·book — 전부 `DataTable` + 모달 다이얼로그 CRUD.

**관찰:** 관리 화면은 CTS(신문)와 동일한 **엔터프라이즈 CRUD 패턴**(테이블+모달)을 계승한다. 구조적으로 완결되어 있으나, "무엇을 먼저 해야 하는지" 안내하는 온보딩/가이드가 없다.

### 3.2 출판물 생성 프로세스 (핵심 비교 대상)

| 단계 | 화면/모달 | 입력 필드 수 | 템플릿/마법사 |
| :--- | :--- | :---: | :--- |
| ① 출판물(Title) | `출판물 추가` 모달 | 7 (name, publicationType BOOK/MAGAZINE, subtitle, imprint, series, issn) | **없음** |
| ② 발행본(Edition) | `발행본 추가` 모달 | 최대 15 (name, dueDate, printRun, outputPreset, bindingType, 판/쇄/ISBN 또는 권/호/표지일, 재단폭/높이, 내지두께, 표지두께) | **없음** |
| ③ 문서(Document) | `문서 추가` 모달 → "편집기 열기" | 제목 등 최소 | **없음** |
| ④ 북(Book, 선택) | 문서 선택기 → 재정렬 | 북 이름 등 | **없음** |
| ⑤ 출력 | `Export` → 202 → OutputJob 진행률 → 다운로드 | 출력 프리셋/옵션 | — |

**편의성 관점의 강점(구현 확인):**
- **판/쇄/호 계층 분리 + fork 복제**: `PUBLISHED` 발행본을 바이트 단위 불변으로 보존하면서 `재쇄(REPRINT)`/`개정(REVISION)`을 **1액션으로 복제**한다. 상용에서 명시적 "fork/reprint" 프리미티브를 제공하는 사례는 드물다.
- **책등 폭 자동 계산 + 중철 4배수 프리플라이트**: 총 페이지 수가 바뀌면 표지 화면·북 패널에 권장 책등 폭(mm)을 자동 표시하고, 중철 4배수 위반을 경고로 사전 차단한다. 인쇄 사고를 구조적으로 막는 편의 기능.
- **화면↔PDF 100% 패리티**: 단일 엔진이 브라우저·Node 양쪽에서 동일 mm 좌표·글리프 폭을 산출. "화면과 출력이 다르다"라는 DTP 최대 불안 요소를 제거.
- **비동기 출력**: 300~600쪽 책 PDF를 HTTP 요청에서 분리(202 즉시 응답 + 진행률 + Reaper 좀비 회수). API 응답 ~14–18ms 실측.

**편의성 관점의 약점(구현 확인):**
- **출판물 생성의 "첫 마일"이 순수 폼 입력**이다. 템플릿 갤러리(A4 카탈로그·B5 책자·3단 리플릿·명함·포스터)가 명시적으로 미구현(`GAP_ANALYSIS §4.2`, P1).
- **일반 페이지 복제·문서 템플릿 미구현**(마스터 복제만 지원).
- **폰트 weight/italic 실체 매핑 미구현**(P0) — Bold/Italic이 합성(faux) 처리되어 인쇄 품질·줄바꿈 정확도에 한계.
- **인앱 PDF 프리뷰·웹 RGB PDF/PNG-JPG 내보내기 미구현**(P2) — 클라이언트 검수용 경량 내보내기 부재.

### 3.3 편집 엔진·에디터 (편의성의 깊이)

실구현 확인된 InDesign급 기능: 마스터(Parent) 페이지·동적 텍스트 변수, 문단/문자 스타일(명명 스타일+Clear/Redefine), 다중 페이지 텍스트 스레딩, 표(자동 행높이·다중 면 분할), 글머리/번호 목록, 찾기/바꾸기, 데이터 병합(CSV), 목차/색인/상호참조, 각주/미주, 눈금자/가이드/스마트 스냅, 정렬/분배, 객체 투명도/반전/회전, 미리보기 모드(`W`), 35규칙 Preflight, CMYK PDF(재단선/도련선).

---

## 4. 상용 솔루션의 사용자 흐름 요약 (편의성 렌즈)

> 전문가용(엔터프라이즈) ↔ 소비자/프로슈머 ↔ 디지털 카탈로그 3계열로 나눈다. 상세·출처는 부록 A.

### 4.1 전문가용 엔터프라이즈 (구조·권한·워크플로)

| 제품 | 생성 흐름(개념 단계) | 핵심 편의 기능 |
| :--- | :--- | :--- |
| **WoodWing Studio** | Dossier 템플릿 선택→속성→생성(4~5) | 템플릿 인스턴스화(기사+레이아웃+태스크 일괄 복제), 태스크, 상태+라우팅 규칙+접근 프로파일, **AI Assistant(승인/거부+Undo)**, Publication Channels |
| **vjoon K4** | 템플릿에서 워크플로 시작→호/섹션→태스크 완료(3~4) | K4 템플릿(17.0부터 배치 객체 유지), 동시 작성/디자인, Approval Manager, seven DAM 기본 내장, MadeToPrint |
| **Fabasoft Xpublisher** | 호 생성(템플릿/호 유형→메타데이터, 4)·콘텐츠 생성(4)·발행(2) | 호 템플릿, InDesign 레이아웃 템플릿, BPMN 워크플로, Mindbreeze AI, 멀티채널 |
| **Quark QPP** | 템플릿→속성→편집→Save As(워크플로+배정 내장)→제출(5~6) | Smart Content Designer, 트랙 변경, **Save As 다이얼로그에 워크플로/배정 내장**, Automation Channels, AI Assistant |

### 4.2 소비자/프로슈머 (템플릿·마법사·실시간 협업)

| 제품 | 생성 흐름 | 핵심 편의 기능 |
| :--- | :--- | :--- |
| **Canva** | 형식 선택→템플릿/Magic Design→편집→공유(3) | 수천 템플릿, **Magic Design(프롬프트→온브랜드 템플릿)**, 실시간 다중 편집+댓글+승인자, Brand Kit/템플릿 잠금, Magic Switch(리사이즈/번역) |
| **Marq** | 템플릿/InDesign 임포트→편집→공유(3~4) | InDesign→템플릿 변환, 잠금, 스마트 필드+CSV/시트 데이터 자동화, 실시간 편집+댓글+채팅, 승인 게이트 |
| **Blurb BookWright** | 계정→크기/표지/용지→템플릿→디자인→출력(5~6) | 템플릿, **원클릭 레이아웃 제안**, Text Flow(RTF 자동 배치), 자동 TOC/색인 |
| **Book Bolt** | 프로젝트 유형/트림/내지→생성→디자인→내보내기(5) | **Interior Wizard**, 커버 디자이너(KDP 트림/도련/책등 자동 사이즈), KDP 업로드 준비 완료 내보내기 |
| **Lulu** | 트림/제본→내지 PDF→커버→업로드(4) | **레이아웃 편집기 없음(외부 PDF 가져옴)** — 비교 기준상 특이점 |
| **IngramSpark** | 제목 추가→포맷→북 빌딩 툴→내보내기(5) | 커버 레이아웃, 내지 템플릿, **Word 업로드/직접 타이핑**, 규격 자동 정합 |

### 4.3 디지털 카탈로그/매거진 (타임투퍼블리시 최적화)

| 제품 | 생성 흐름 | 핵심 편의 기능 |
| :--- | :--- | :--- |
| **Publitas** | PDF 업로드→자동 변환→핫스팟→발행(3) | 자동 링크/스마트 SKU 태깅, 기기별 프리뷰 |
| **Issuu** | 업로드→변환→메타데이터→발행(3~5) | 플립북, 드롭박스/구글 임포트, 페이지별 분석 |
| **FlipHTML5** | PDF/템플릿→편집→발행(3) | 900+ 템플릿, ChatGPT 텍스트·텍스트투이미지·AI 챗봇 |
| **Flipsnack** | 페이지 크기→템플릿→콘텐츠→브랜드색→발행(3~4) | 템플릿, 접근성 템플릿, AI 대체텍스트/번역 |
| **Magloft** | PDF 업로드 또는 TypeLoft 드래그드롭→앱 발행(3) | 재사용 빌딩 블록, 반응형 1레이아웃, 앱스토어 심사 지연(2~5일) |

---

## 5. 사용자 편의성 7개 축 비교 분석

### 5.1 온보딩·첫 마일 (격차: **크다**)

- **publix**: 회사→기본 계정 부트스트랩은 기능상 완결되지만, 이후 출판물 생성까지 **가이드/마법사가 전무**하다. "처음 사용자가 10분 안에 첫 책을 만들 수 있는가?"라는 기준에서 취약.
- **상용**: Canva는 즉시 가입→템플릿 클릭, Book Bolt는 Interior Wizard, Fabasoft는 호 템플릿 선택으로 첫 산출물까지 가이드한다.
- **시사점**: "Edition 템플릿"이나 "시작 템플릿 갤러리"를 도입하면 `Title→Edition→Document` 3단계 폼 입력을 1액션으로 압축할 수 있다. WoodWing의 Dossier 템플릿 인스턴스화가 직접적 참조 모델이다.

### 5.2 출판물 생성 프로세스 (격차: **최대**)

- publix는 **테이블+모달 폼의 3계층 CRUD**다. 정확하고 검증이 강하지만, 반복 작업(신간·재쇄·호 생성)마다 동일 필드를 수동 재입력해야 한다.
- 상용의 공통 패턴은 **"템플릿 인스턴스화"**: Fabasoft 호 템플릿이 호 구조 전체를, WoodWing Dossier 템플릿이 기사+레이아웃+태스크를, vjoon이 "템플릿에서 워크플로 시작"을 1액션으로 복제한다.
- **publix의 fork가 이미 이 패턴의 싹**이다(재쇄/개정 1액션 복제). 다만 fork는 "기존 발행본의 복제"에 한정되고, "빈 새 발행본을 템플릿에서 생성"하는 경로가 없다.

### 5.3 편집 기능 깊이 (격차: **publix 우위**)

- publix는 InDesign의 전문 출판 코어(마스터·스타일·스레딩·TOC/색인/상호참조·표·데이터 병합)를 브라우저에서 제공한다. 이는 소비자급(Canva/Blurb)과 디지털 카탈로그군(Publitas/Issuu)이 **아예 제공하지 않는** 영역이며, 엔터프라이즈(Fabasoft/WoodWing)와 동급이다.
- **유일한 실질 격차**: 폰트 weight/italic 실체 매핑(P0)·베지어 펜/패스 위 텍스트/GREP/별색(P2). 전문 그래픽 디자이너 유치에는 이 지점이 걸림돌이다.

### 5.4 협업 (격차: **publix 우위**)

- 전문 인쇄 DTP는 거의 전부 **체크아웃+태스크**(비실시간)다. 실시간 동시 편집은 Canva/Marq 같은 소비자급에만 존재한다.
- publix는 **WS 실시간 편집 + 문서 잠금 TTL/heartbeat/강제 해제 + 낙관적 버전 충돌(409)**로, "프로 인쇄 정확성"과 "실시간 협업"을 동시에 제공한다. 이 조합은 비교 대상 중 사실상 유일하다.

### 5.5 검토/승인 (격차: **구조 동급, UI 친절도 부족**)

- publix의 `DRAFT→IN_REVIEW→APPROVED→PUBLISHED→ARCHIVED` + 5역할(VIEWER/EDITOR/REVIEWER/APPROVER/OUTPUT) + ALLOW/DENY는 WoodWing(상태+라우팅+접근 프로파일), Quark(Save As에 워크플로 내장), Fabasoft(BPMN)와 동일한 "상태-권한 연동" 원리를 따른다.
- 차이는 **노출 방식**: Quark는 워크플로·배정 선택이 저장 다이얼로그에 내장되어 마찰이 적고, WoodWing은 상태 변경 시 편집 권한이 자동으로 잠긴다. publix는 상태 변경이 별도 모달(`EditionStatusDialog`)이고, 상태-권한 연동이 화면에 명시적으로 시각화되어 있지 않다.

### 5.6 DAM/에셋 (격차: **동급 이상**)

- publix의 **불변 `AssetVersion`(원본/프록시 분리) + `AssetPlacement.isOutdated` 드리프트 경고**는 과거 판 재출력을 손상 없이 보장하는, vjoon seven(라이선스 만료 시 사용 차단)·Fabasoft(사용권 제어)와 견줄 만한 강점이다.
- 상대적 약점: 에셋을 페이지로 **드래그 앤 드롭**하는 시각적 배치 UX(Canva/Marq)와 에셋 검색/썸네일 브라우징의 성숙도가 publix는 admin CRUD 수준이다(Place Gun은 있으나 시각적 DAM 브라우저가 아니다).

### 5.7 출력/내보내기 (격차: **백엔드 우수, 노출 방식 개선 여지**)

- publix의 비동기 `OutputJob`(202→진행률→다운로드)은 300~600쪽 PDF의 HTTP 타임아웃·메모리 고갈을 구조적으로 제거한다. Quark Automation Channels·WoodWing 상태 트리거 PDF와 목적이 동일하다.
- **UX 차이**: 상용은 출력을 **"상태 전이" 또는 "미리 구성된 채널"로 숨긴다**(WoodWing: 특정 상태 도달 시 PDF 자동 생성; Quark: 채널 1회 설정). publix는 이를 **명시적 Job 목록**으로 노출한다. 기능은 더 투명하지만 "저장하면 출력됨"의 무마찰과는 다르다.
- **결정적 격차**: 인앱 PDF 프리뷰·웹 RGB PDF/PNG-JPG 내보내기 부재(P2)는 클라이언트 검수·웹 공유라는 일상 시나리오를 못 받춘다.

### 5.8 AI 지원 (격차: **크다, 전략적 후순위 항목**)

- publix는 **MCP 에이전트(레이아웃 Op, OAuth 2.1)**를 갖췄지만 이는 "도구 호출 자동화"이지 "생성형 AI"가 아니다.
- 상용은 세 가지 형태로 수렴 중: ① 편집기 내 텍스트 어시스트(WoodWing/Mindbreeze/Quark), ② 생성 미디어(InDesign Firefly·Canva Magic·FlipHTML5), ③ **가드 적용** — 승인/거부 제안 카드+Undo(WoodWing), AI가 존중해야 할 템플릿 잠금(Canva), "검토·되돌리기 가능한" 레이아웃 편집(InDesign AI Assistant beta).
- **판단**: publix의 MCP 아키텍처는 향후 생성형 AI를 "검증 가능한 Op 단위"로 안전하게 붙이기에 유리한 토대다. 단, 지금은 가시적인 AI 편의 기능이 없다.

---

## 6. 항목별 갭 매트릭스 (요약)

| 편의성 축 | publix 현황 | 상용 벤치마크 | 격차 | 우선순위 제안 |
| :--- | :--- | :--- | :---: | :--- |
| 온보딩/가이드 | 부트스트랩만, 가이드 없음 | 가이드 온보딩(Blurb/Book Bolt) | 크다 | P1 |
| 출판물 생성 템플릿 | 없음(순수 폼 3계층) | 템플릿 인스턴스화(Fabasoft/WoodWing) | **최대** | **P0** |
| 시작 템플릿 갤러리 | 미구현(GAP §4.2) | A4/B5/리플릿/명함 템플릿 | 크다 | P1 |
| 일반 페이지 복제 | 미구현 | InDesign 표준 | 중간 | P1 |
| 폰트 weight/italic | 합성 처리(P0 미착수) | 실체 TTF/OTF 매핑 | 크다 | **P0** |
| 편집 기능 깊이 | InDesign급 | 엔터프라이즈 동급 | **우위** | — |
| 협업 | 실시간 WS+잠금 | 체크아웃(비실시간) | **우위** | — |
| 검토/승인 | 5상태+5역할, 별도 모달 | 상태-권한 연동, 마찰 낮음 | 동급(UI 개선 여지) | P2 |
| DAM/에셋 | 불변 버전+드리프트 | seven/Fabasoft/Canva | **동급 이상** | — |
| 드래그드롭 에셋 배치 | Place Gun(제한적) | Canva/Marq 시각 배치 | 중간 | P2 |
| 출력 UX | 비동기 Job(투명) | 상태/채널 숨김(무마찰) | 개선 여지 | P2 |
| 인앱 PDF 프리뷰 | 미구현(P2+) | WoodWing/Publitas 기기 프리뷰 | 크다 | P2 |
| 웹 RGB/PNG-JPG 내보내기 | 미구현(P2) | Canva/디지털군 표준 | 중간 | P2 |
| 생성형 AI | MCP Op만, 생성형 없음 | Firefly/Magic/Mindbreeze | 크다 | P3(전략) |

---

## 7. 결론 및 개선 제안

**결론.** publix 웹DTP는 "편집 엔진·협업·데이터 불변성"이라는 **전문가용 본질**에서는 상용 엔터프라이즈 DTP와 동급이거나 우위다. 그러나 "출판물 생성"이라는 **가장 빈번한 진입 작업**이 템플릿·마법사 없이 순수 폼 입력으로 남아 있어, **신규 사용자와 반복 작업에서 가장 큰 편의성 손실**이 발생한다. 요약하면 **"깊이는 프로급, 첫 마일은 미완성"**이다.

**개선 제안 (편의성 우선순위):**

1. **[P0] Edition/문서 템플릿 인스턴스화.** WoodWing Dossier·Fabasoft 호 템플릿처럼, 한 액션으로 `Title→Edition→Document` 구조와 페이지 플랜·번호 매기기·스타일 소스를 선점하는 "발행본 템플릿"을 도입한다. 기존 fork 로직이 그 토대다.
2. **[P0] 폰트 weight/italic 실체 매핑.** 합성 Bold/Italic은 인쇄 품질 사고의 원인이므로, `(family, weight)` 실체 파일 매핑을 우선 도입한다(`GAP_ANALYSIS §3.1`).
3. **[P1] 시작 템플릿 갤러리 + 일반 페이지 복제.** A4 카탈로그·B5 책자·3단 리플릿·명함·포스터 등 시작 템플릿과 `duplicatePage`를 제공해 첫 산출물까지의 시간을 단축한다.
4. **[P1] 온보딩 가이드.** 부트스트랩 이후 "첫 출판물 생성"을 안내하는 빈 상태(empty state) 가이드를 추가한다.
5. **[P2] 인앱 PDF 프리뷰 + 웹 RGB/PNG-JPG 내보내기.** 클라이언트 검수·웹 공유 시나리오를 받춘다.
6. **[P2] 검토/승인 UX 개선.** 상태-권한 연동을 화면에 시각화하고, Quark식 "저장 다이얼로그 내 워크플로 내장"으로 마찰을 줄인다.
7. **[P3, 전략] 생성형 AI.** MCP 아키텍처를 "검증 가능한 Op 단위"로 재사용해, WoodWing식 승인/거부+Undo 가드를 전제로 한 생성형 AI를 후순위로 검토한다.

---

## 부록 A — 상용 제품 출처(요약)

- **InDesign/InCopy/Server**: Book 생성/동기화/페이지 번호/TOC/색인/상호참조, Server 개요, GenAI(AI Assistant beta·Firefly) — Adobe Helpx 공식 문서.
- **WoodWing Studio**: Dossier(템플릿 인스턴스화)·Tasks·Publication Channels·AI Assistant(승인/거부+Undo)·Assets — helpcenter.woodwing.com.
- **vjoon K4**: 템플릿 워크플로 시작·동시 편집·Approval Manager·seven DAM·MadeToPrint·Firefly(CC 2026) — vjoon.com, Query Panel Reference(PDF).
- **Fabasoft Xpublisher**: 호/콘텐츠 생성 단계·호 템플릿·InDesign 레이아웃 템플릿·BPMN·Mindbreeze AI·멀티채널 — help.cloud.fabasoft.com.
- **Quark QPP**: Create New/Save As(워크플로+배정 내장)·트랙 변경·Automation Channels·AI Assistant — quark.com 공식 가이드.
- **Canva**: Magic Design·Brand Controls/템플릿 잠금·실시간 협업·승인자·주문 인쇄(8 UI 단계) — canva.com/help.
- **Marq**: InDesign 임포트·잠금·스마트 필드·데이터 자동화·실시간 협업·승인 게이트 — marq.com.
- **Blurb BookWright**: 템플릿·원클릭 레이아웃·Text Flow·자동 TOC/색인 — blurb.com.
- **Book Bolt**: Interior Wizard·커버 디자이너(KDP 규격 자동) — bookbolt.io / bookbolt.kb.help.
- **Lulu**: 내지 PDF 가져오기(레이아웃 편집기 없음)·Cover Creator — lulu.com.
- **IngramSpark**: 북 빌딩 툴(커버/내지 템플릿·Word 업로드) — ingramspark.com.
- **Publitas**: 3단계(PDF 업로드→변환→발행)·자동 SKU 태깅 — publitas.com / support.publitas.com.
- **Issuu**: 업로드→변환→메타데이터→발행 — help.issuu.com.
- **FlipHTML5**: PDF/템플릿→편집→발행·AI 텍스트/이미지/챗봇 — fliphtml5.com.
- **Flipsnack**: 템플릿·AI 대체텍스트/번역 — flipsnack.com.
- **Magloft**: PDF 업로드/TypeLoft·앱 발행(빌드 1~2일 + 스토어 심사 2~5일) — magloft.com.

> **신뢰도 주의:** vjoon·Marq·Flipsnack·FlipHTML5의 정확한 클릭 수는 마케팅 페이지 기반(Medium). Issuu/Magloft/Lulu/Blurb/Marq의 생성형 AI는 문서 미확인(assert 하지 않음). `publitas.com`은 직접 fetch 403으로, 공식 색인 페이지·support 문서 기반.
