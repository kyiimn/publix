# publix 웹DTP — 출판물 기획→편집 인계 프로세스 분석 및 개선방안 (논의용)

> **작성일:** 2026-12-21
> **성격:** **논의 단계용 분석 문서.** 구현 착수 계획이 아니다. 개선방안은 방향성 제안 + 미결 논의 포인트로만 제시한다.
> **분석 대상:** ① 현재 구현된 권한 구조(companyRole + RoleAssignment)와 생성 프로세스(Title→Edition→Document→Book)의 실태, ② 상용 엔터프라이즈 솔루션(WoodWing Studio·vjoon K4·Fabasoft Xpublisher·Quark QPP·Adobe InDesign/InCopy)의 동일 프로세스 구조, ③ 격차와 개선 방향.
> **근거:** publix 측은 **실코드 검증**(`apps/dtp/api/src/modules/*`, `apps/dtp/layout/src/routes/*`, `placement-sync.ts` 등). 상용 측은 **벤더 공식 도움말/관리자 가이드**(인라인 링크). 문서가 침묵하는 부분은 추론이라 명시한다.

---

## 1. 요약 — 3문장 결론

1. 현재 publix의 생성 프로세스는 **API 권한 설계(RoleAssignment 기반)와 UI 배치(/admin 전용)가 불일치**하여, 실질적으로 모든 "기획" 업무가 ADMIN/OPERATOR의 4개 분리 관리 화면에서만 가능하다. 일반 멤버(편집자)가 출판물 화면에서 할 수 있는 것은 Title 생성(그 직후 막다른 길이 됨)과 기존 문서 열기뿐이다.
2. 상용 엔터프라이즈 3사(WoodWing·K4·Fabasoft)는 모두 **"설정(admin)은 한 단계 위에서 1회, 발행 단위 초기화는 편집 화면에서 1개 다이얼로그/마법사"**로 분리한다. 특히 **페이지 규격은 발행단위 레코드의 필드가 아니라 템플릿 아티팩트(.indd)의 속성**이며, 마법사는 "어느 템플릿을 쓸지"만 고른다.
3. 따라서 사용자의 직감 — *"출판물을 기획할 수 있는 사용자가 관리자 화면이 아닌 곳에서, 하나의 다이얼로그 안에서 편집 가능한 상태까지 생성해내야 하는 게 아닌가"* — 은 **상용 솔루션이 실제로 채택하고 있는 표준 패턴과 정확히 일치**한다.

---

## 2. 현재 구현 프로세스의 실태 (실코드 검증)

### 2.1 권한 구조 — 2계층

| 계층 | 값 | 부여 방법 | 용도 |
| :--- | :--- | :--- | :--- |
| **테넌트 역할** (`User.companyRole`) | ADMIN / OPERATOR / MEMBER | 계정 생성 시 관리자 지정 | 업체 설정·사용자·자원 관리. ADMIN/OPERATOR는 모든 콘텐츠 역할 단축 획득 |
| **콘텐츠 역할** (`RoleAssignment`) | VIEWER / EDITOR / REVIEWER / APPROVER / OUTPUT (+ALLOW/DENY) | `/admin/role-assignment`에서 관리자만 부여 | 출판물(Title)·발행단위(Edition) 스코프별 행위 권한 |

설계 의도상 **MEMBER는 RoleAssignment가 부여된 출판물/발행단위에서만** 콘텐츠 작업이 가능하다. 이는 WoodWing(그룹+Access Profile)·open.junixx(그룹+예외+하드블록)와 동일한 업계 표준 구조다. **구조 자체는 문제가 아니다.**

### 2.2 생성 체인의 관계와 순서 (도메인 관계)

```
Title (출판물: BOOK | MAGAZINE — ISBN/ISSN·시리즈·임프린트)
 └─< Edition (발행단위: 판/쇄 또는 권/호 — 상태·마감·부수·재단/제본 사양)
      ├─< Document (조판 문서 — storageUid·version·잠금)   ← 재단 폭/높이가 초기 규격으로 상속됨
      ├─< Book (북 매니페스트) ─< BookDocument (sortOrder) >─ Document
      └─< OutputJob (비동기 PDF 출력 큐)
RoleAssignment = (User|Dept) × (Title|Edition) × 역할 × ALLOW|DENY
```

순서 강제는 DB FK로만 존재한다(하위 없이 상위 생성 불가). **"무엇을 먼저 만들어야 하는지"를 안내하는 UI 장치는 없다.**

### 2.3 화면 배치와 실제 수행 주체 (검증 결과)

| 작업 | API 권한 게이트 (검증) | UI 위치 (검증) | **실제로 실행 가능한 자** |
| :--- | :--- | :--- | :--- |
| Title 생성 | **게이트 없음** — 인증된 모든 멤버, 쿼터만 검사 (`title.service.ts create`) | `/` 출판물 목록 + `/admin/title` | 누구나 — **그러나 아래 2.4-A 참조** |
| RoleAssignment 부여 | ADMIN/OPERATOR (`requireDtpAdmin`) | `/admin/role-assignment` | 관리자만 |
| Edition 생성 | Title 스코프 **EDITOR** (`assertTitleRole`) | **`/admin/edition`에만 존재** | **UI상 관리자만** (UI가 `companyRole` ADMIN/OPERATOR로 리다이렉트) |
| Document 생성 | Edition **EDIT** 행위 + DRAFT 상태 (`assertEditionAction`) | **`/admin/document`에만 존재** | UI상 관리자만 |
| Book 생성 | Edition EDIT | **`/admin/book`** + 편집기 북 패널 | UI상 관리자만(문서 구성은 편집기 내 가능) |
| 상태 전이 (DRAFT→…) | 역할×상태 매트릭스 — API는 REVIEWER/APPROVER도 수행 가능 | `/admin/edition`의 상태 다이얼로그 | **UI상 관리자만** |

**핵심 발견 — API/UI 불일치:** API는 RoleAssignment 기반으로 일반 멤버(EDITOR)의 Edition/Document 생성을 허용하지만, **생성 UI가 전부 `/admin` 섹션(ADMIN/OPERATOR 전용 게이트)에 배치**되어 있어, API가 허용하는 "편집자의 기획·생성"이 화면으로는 불가능하다. Publisher 화면(`/`, `/editions/$titleUid`)은 멤버에게 사실상 **읽기 전용 뷰어**다.

### 2.4 발견된 프로세스 결함 5가지

**A. 멤버의 Title 생성은 막다른 길이다.**
생성 API에 역할 게이트가 없어 누구나 Title을 만들 수 있지만, 생성자에게 **자동 RoleAssignment가 부여되지 않는다**. 결과(검증): 생성자는 `GET /titles?mine=true`(RoleAssignment 기반 필터)에서 **자신이 만든 Title이 사라지고**, `GET /titles/:uid`도 403 ROLE_DENIED, Edition 생성도 403. 관리자가 role-assignment를 부여하기 전까지 완전히 죽은 객체가 된다.

**B. 문서 규격(책의 규격)의 경로가 보이지 않는다.**
실제 동작(검증): `POST /documents`가 `buildMinimalDocumentData(edition.trimWidthMm, edition.trimHeightMm)`로 초기 문서를 만든다. 즉 **Edition의 재단 폭/높이가 문서의 초기 페이지 크기로 상속**되며(미설정 시 A4 210×297, 1단, 1페이지), 상세 규격(단 수·여백·도련·스프레드)은 편집기 안의 문서 규격 다이얼로그에서 **생성 후에만** 수정 가능하다. 그러나 이 상속 관계가 **어떤 화면에도 표시되지 않고**, 문서 생성 다이얼로그는 "발행단위 선택 + 문서명" 2개 필드뿐이다. → "책의 문서 규격은 어디서 설정하는가?"에 대한 답이 시스템 안에 존재하지만 **발견 불가능**하다.

**C. 관계·순서·주체가 화면 구조로 읽히지 않는다.**
Title·Edition·Document·Book이 **수평적인 4개 관리 화면**으로 배치되어 있다. 계층 관계(Title ⊃ Edition ⊃ Document, Book ⊃ BookDocument), 생성 순서, 그리고 각 단계가 필요로 하는 사전 조건(예: "문서 규격을 바꾸려면 먼저 발행단위의 재단 사양을 확인하라")이 어떤 화면에도 시각화되어 있지 않다. 관리자가 아닌 신규 사용자는 이 시스템의 개념 모델을 화면에서 **역설계(reverse-engineer)할 수밖에 없다**.

**D. "기획"이 없다 — 생성의 시점에 인계가 없다.**
상용 솔루션은 발행 단위/도시에 생성 시점에 태스크·배정이 자동 발생한다(아래 §3). publix는 생성이 끝나면 그냥 끝이다. "이 판에 누가 무엇을 해야 하는지"는 시스템 어디에도 존재하지 않고, 편집자는 자기 역할이 부여된 발행단위 목록에서 수동으로 찾아야 한다.

**E. 상태 전이 UI가 관리 화면에 갇혀 있다.**
워크플로 매트릭스는 EDITOR의 REQUEST_REVIEW, REVIEWER의 COMMENT/REJECT, APPROVER의 APPROVE/PUBLISH 등 **역할 분리를 정밀하게** 설계했으나, 상태 전이 다이얼로그가 `/admin/edition`에만 있어 실제 편집자·검수자·승인자는 자기 단계의 행위를 화면에서 수행할 수 없다.

### 2.5 현재 프로세스로 "첫 편집까지" 걸리는 경로 (관리자 기준)

관리자 1인이 신간 1권을 "편집자가 편집 시작 가능한 상태"까지 만들려면:
`/admin/role-assignment`(부여) → `/admin/edition`(발행단위 생성, 재단 사양 입력) → `/admin/document`(문서 N회 생성) → `/admin/book`(북 생성) → 편집기에서 문서 규격 확인/수정 + 북에 문서 추가 → 편집자에게 알림(**수단 없음**). **최소 4개 화면 + 편집기 왕복 + 화면 밖 커뮤니케이션.** Edition 재단 사양을 빠뜨리면 모든 문서가 A4로 태어나고, 편집자가 규격을 하나씩 수동 수정해야 한다.

---

## 3. 상용 엔터프라이즈 솔루션의 프로세스 구조 (공식 문서 기반)

### 3.1 WoodWing Studio (구 Enterprise/Content Station)

**(a) 관리자 설정 — Studio Server 백오피스 (1회):**
- **Brand**(출판물 정체성)를 Brands 페이지에서 생성하면 Publication Channel·Category·Workflow·User Authorizations·Routing·Admin Authorizations 영역이 자동으로 생김 ([Creating a Brand](https://helpcenter.woodwing.com/hc/en-us/articles/360041387792-Step-1-Creating-a-Brand))
- **Issue**: Brands → Publication Channel → Add Issue — **단일 폼**(Name, Publication Date, Deadline, **Expected Pages**, Description, Active) ([Creating an Issue](https://helpcenter.woodwing.com/hc/en-us/articles/360041823331-Creating-an-Issue-in-Studio-Server))
- **레이아웃 템플릿**: 시스템 관리자가 InDesign 레이아웃을 체크인하며 `Save as Template` — 템플릿이 스타일·스와치·플레이스홀더 프레임·텍스트 변수(**페이지 규격 포함**)를 담음 ([Working with layout templates](https://helpcenter.woodwing.com/hc/en-us/articles/360041018712-Working-with-layout-templates-or-Layout-Module-templates-in-Studio-for-InDesign))

**(b) 편집자 생성 — Studio 작업 UI:**
- Issue 관리는 Studio 안에도 있으나 **Brand Admin Authorizations + Planning이 켜진 Access Profile** 필요 — "Brand 관리자의 업무"로 명시됨. `Create new…` → 속성 창 → `Create & close` ([Managing Issues](https://helpcenter.woodwing.com/hc/en-us/articles/360040142632-Managing-Issues-in-Studio))
- **Dossier**(기사 단위 컨테이너): 편집자가 `Create new…` → Dossier 아이콘 → Brand별 템플릿 선택 → `Next` → 속성 → `Create`. 템플릿 인스턴스화가 **기사+레이아웃+태스크를 복제**해 통째로 만들어 냄 ([Working with Dossiers](https://helpcenter.woodwing.com/hc/en-us/articles/360040547151-Working-with-Dossiers-in-Studio))

**(c) 페이지 규격 바인딩:** Issue 레코드에는 규격 필드가 **없다**. 규격은 레이아웃 템플릿(.indd)이 담고, 레이아웃 편집은 InDesign(Studio for InDesign)에서만 가능하다고 공식 문서화([Working with layouts](https://helpcenter.woodwing.com/hc/en-us/articles/26957771351569-Working-with-layouts-in-Studio)).

**(d) 페이지 플랜(플랫플랜):** WoodWing 자체는 플래닝을 **외부 플래너(JournalDesigner/DataPlan 등)에 위임**. 플래너가 N면을 계획하면 인터페이스가 **템플릿 레이아웃을 생성하고 "계획된 면 수만큼 템플릿 페이지를 복제"**. 계획 면은 `InstanceType=Planning` + 플래그로 표시되고, 디자이너가 InDesign에서 열면 플러그인이 면 추가/삭제/재번호화·광고 배치를 수행 ([Planning — Integration Guide](https://woodwing.github.io/enterprise-integration-guide/1040-planning)). 읽기 전용 뷰가 **Publication Overview**(생성/계획/누락 면 + 워크플로 상태 + Route-To) ([링크](https://helpcenter.woodwing.com/hc/en-us/articles/360040547551-Using-the-Publication-Overview-Application-in-Studio))

**(e) 인계:** **Task**(파일 첨부 + 사용자/그룹 라우팅 + 워크플로 상태), **Route To**, Dossier 공유 컨텍스트. ([Working with Tasks](https://helpcenter.woodwing.com/hc/en-us/articles/360040547631-Working-with-Tasks-in-Studio))

### 3.2 vjoon K4

- **설정(admin):** `K4 Admin`(웹)에서 출판물·호·섹션·언어 변형·메타데이터·워크플로(그래피컬 편집기)·템플릿 관리 ([Administrate K4](https://vjoon.com/what-we-offer/overview-of-k4-old/administrate-k4/) — 벤더 제품 페이지, 단계별 도움말은 비공개). vjoon 작성 통합 가이드로 확인: 출판물 이중클릭 → `Publication > Issues` → 호 설정(Issue Type·발행일·아티클 순서), 출판물 자체도 **Cross-Media Publishing 템플릿에서 생성** ([K4 Integration with Twixl Publisher](https://twixlmedia.com/files/support/zendesk/downloads/K4_Integration_with_Twixl_Publisher_EN.pdf))
- **작업 시작(편집자):** `New` → `New Print Article` / **`Document from Template`**(해당 출판물에 템플릿이 있으면) → **`Start Workflow` 1개 다이얼로그**(이름·섹션·호·메타데이터) → **"시스템이 워크플로에 정의된 후속 태스크를 자동 배정"** ([Creating Objects](https://uedit.novusinnov8.com:8180/K4ContentPortal/help/2_user_guide_section/new_objects/), [Starting Workflows](https://uedit.novusinnov8.com:8180/K4ContentPortal/help/3_article_editor_section/create_new/start_workflow/))
- **인계:** Query Panel이 **받은편지함**("accept the tasks that have been assigned to you" — 개인 또는 그룹 배정) → `Accept Task` → `Finish Task`(신규 버전 저장 + 후속 태스크 자동 배정) ([Query Panel Reference](https://k4.agentur-publik.de/K4ContentPortal/help/PDFs/Query%20Panel%20Reference_EN.pdf), [Finishing Work](https://uedit.novusinnov8.com:8180/K4ContentPortal/help/2_user_guide_section/finish_work/)). 태스크 의존성: "레이아웃은 배치된 모든 콘텐츠가 Final일 때만 Final이 될 수 있음" ([About vjoon K4](https://uedit.novusinnov8.com:8180/K4ContentPortal/help/1_welcome_section/))
- **규격/플랫플랜:** Start Workflow 다이얼로그에 규격 필드 없음(이름·섹션·호·메타데이터만) — 레이아웃은 InDesign 문서 기반이므로 규격은 템플릿(.indd)에 있음(**추론**: 문서가 침묵, "레이아웃=InDesign 문서"라는 사실에서 도출). 플랫플랜은 외부(JournalDesigner) 연동 ([K4 Integrations](https://vjoon.com/what-we-offer/overview-of-k4/integrate-with-k4/k4-integrations-and-poc/))

### 3.3 Fabasoft Xpublisher (Media Edition)

- **설정(admin) — Configuration:** **Issue Type**(Standard/Additional Components + Deployment Formats — **호 템플릿의 구조 정의**), **Layout Template**(InDesign 버전 선택 → 이름 + 프로덕션 서비스 → **`.indd` + 매핑 파일 + 프리뷰 업로드** → 승인[Release for Usage] 워크플로 — 사용자는 승인된 템플릿만 보임) ([Administration Help](https://help.cloud.fabasoft.com/index.php?topic=doc%2FUser-Help-Fabasoft-Xpublisher-Media-Edition-eng%2Fadministration-help-configuration.htm))
- **편집자 생성:** 매거진 대시보드에서 `Editor`/`Editor-in-Chief`/`All Rights` 역할이 **`Create Issue` → 템플릿 또는 Issue Type 선택 → 메타데이터(호 유형·호수·연도·마감·발행일·**Number of Pages**·ISSN) → `Next`** — 마법사형 ([Magazines/Create Issues](https://help.cloud.fabasoft.com/index.php?topic=doc%2FUser-Help-Fabasoft-Xpublisher-Media-Edition-eng%2F-magazines-.htm))
- **페이지 규격 바인딩:** Create Issue 필드에 **규격 필드가 없다**(예정 페이지 수만). 규격은 **Layout Planning에서 빈 페이지에 `.indd` 레이아웃 템플릿을 더블클릭으로 붙일 때** 템플릿이 공급한다. "Deployment Formats"는 출력 포맷이지 페이지 규격이 아님.
- **플랫플랜:** Layout Planning = 플랫플랜(컴포넌트별 그룹핑·섹션/상태 색상 바·`+`로 빈 페이지 삽입·빈 페이지에 템플릿 부착) (같은 문서)
- **인계:** **Task**(지정 Editor·기한·선행 작업[Predecessors] → 사용자 worklist에 activity 생성) + Workroom 역할 ([Tasks](https://help.cloud.fabasoft.com/index.php?topic=doc%2FUser-Help-Fabasoft-Xpublisher-Media-Edition-eng%2Ftasks.htm))

### 3.4 Quark Publishing Platform NextGen (참고 — 다른 모델)

QPP는 **콘텐츠-우선 모델**로, 공식 문서에 publication/issue/edition 플래닝 객체가 존재하지 않는다(구조: Content Types·Content Models·Collections·Workflows·Publishing Channels). 대신:
- **Smart Content Designer**의 publishing template(QXP)에서 **마스터 페이지 + 페이지네이션 규칙**이 규격을 담고, **"발행 시점에 콘텐츠를 흘려 넣어 페이지 생성"** (["Pagination means the creation of pages by flowing the actual content"](https://quark.com/documentation/quark_publishing_platform/NextGenv3.0/en/QPPNG%20Smart%20Content%20Designer%20User%20Guide/_22b5a6c4-d186-48d4-912d-993ed9da695a.html))
- 인계: `Save As` 다이얼로그에 **워크플로 + Assign To(사용자/그룹)를 내장** — 저장과 동시에 다음 담당자에게 배정 ([User Guide](https://www.quark.com/documentation/quark_publishing_platform/NextGen/en/Quark%20Publishing%20Platform%20NextGen%20User%20Guide/_b7f7919b-289b-4fbf-ba1e-9235e87657b8.html))
- 즉 **잡지/도서의 "판·호 플래닝" 비교 대상으로는 부적합**(자동 페이지네이션 모델)하나, "저장 다이얼로그에 인계 내장" 패턴은 참고 가치가 크다.

### 3.5 Adobe InDesign/InCopy (베이스라인)

- 관리 티어 없음 — **프로덕션 디자이너가 구성자**: `New Document` 다이얼로그(프리셋·규격·여백·단·도련)에서 규격 확정, 프리셋 저장/배포 가능 ([Create new documents](https://helpx.adobe.com/indesign/desktop/create-and-organize-pages/create-documents/create-new-documents.html)). Book(`.indb`)은 스타일·번호 동기화만 담당, **페이지 규격은 각 문서의 속성**(북이 규격을 강제하지 않음 — 문서가 침묵하나 공유 목록에 규격이 없음에서 도출한 **추론**).
- 인계: `.icma` 어사인먼트 + ICAP/IDAP 패키지, 체크아웃 잠금. 흥미로운 뉘앙스: **"Assigned To … 는 정보 표시 목적으로만 사용되며 권한을 부여하지 않는다"** ([Sharing content](https://helpx.adobe.com/incopy/using/sharing-content.html)) — Adobe의 인계는 "포인터"일 뿐, 권한 기반 인계가 아님.

### 3.6 종합 비교표

| 질문 | WoodWing | vjoon K4 | Fabasoft | Quark | InDesign/InCopy | **publix (현재)** |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 출판물 계층 | Brand | Publication | Workroom→Magazine | (없음) | (없음) | Title |
| 발행단위 계층 | Issue | Issue | Issue(+Issue Type) | (없음) | Document | Edition |
| 구조 설정(admin, 1회) | Studio Server | K4 Admin | Configuration | Admin 탭 | — | `/admin` 자원+role-assignment |
| 발행단위 초기화(반복) | **Issue 1 다이얼로그** | Start Workflow 1 다이얼로그 | **Create Issue 마법사** | Create New | New Document | **발행단위/문서/북 3개 분리 화면** |
| 문서 초기화 | Dossier 템플릿 인스턴스화(기사+레이아웃+태스크 복제) | Document from Template(후속 태스크 자동) | Layout Planning(빈 면+템플릿 부착) | 발행 시 자동 페이지네이션 | 수동 | **문서명만 입력(빈 1페이지)** |
| **페이지 규격 소스** | **.indd 레이아웃 템플릿** | **.indd 레이아웃 템플릿** | **.indd 레이아웃 템플릿** | QXP publishing template | New Document 프리셋 | **Edition 재단 폭/높이(비가시적 상속) → 편집기 내 수동 수정** |
| 예정 페이지 수 | Expected Pages 필드 | (외부 플래너) | Number of Pages 필드 | 없음 | 문서 수동 | **없음** |
| 플랫플랜 | Publication Overview + 외부 | 외부(JournalDesigner) | Layout Planning | 없음 | Pages 패널 | **없음**(북 패널이 사실상 후보) |
| 인계 | Task + Route To + 상태 | 자동 태스크 배정 + 받은편지함 | Task(선행작업) + worklist | Save As에 워크플로+Assign To | .icma(정보성 Assigned To) | **없음**(상태 다이얼로그는 /admin에 갇힘) |
| 편집자의 생성 접근 | Dossier 생성 가능 | Start Workflow 가능 | Create Issue 가능(역할별) | Create New 가능 | 디자이너만 | **불가**(/admin 게이트) |

---

## 4. 격차 분석 — 상용이 공유하는 5가지 패턴 대비

1. **"규격은 템플릿 아티팩트의 속성이다."** 상용 4개 시스템 모두 페이지 규격이 발행단위 레코드의 필드가 아니라 `.indd`/publishing template에 있고, 발행단위 레코드는 메타데이터+**예정 페이지 수**만 담는다. publix가 Edition 재단 폭/높이를 메타데이터로 둔 것 자체는 나쁘지 않다(책등 계산·인쇄 사양의 단일 소스로 기능함). 문제는 **(a) 이 값이 문서 초기 규격으로 상속된다는 사실이 비가시적이고 (b) 상세 규격을 바꾸는 유일한 수단이 편집기 내부**라는 것.
2. **"예정 페이지 수 ≠ 페이지 생성."** 상용은 누구도 "240페이지"를 메타데이터 필드에만 넣고 끝내지 않는다. WoodWing은 템플릿 페이지를 계획 수만큼 복제하고, Fabasoft는 빈 면을 만들고 템플릿을 부착하며, K4는 템플릿 레이아웃을 복사한다. publix는 1페이지짜리 빈 문서를 만들 뿐이다.
3. **"계층은 여러 단계여도, 인스턴스는 1개 다이얼로그다."** Brand→Channel→Issue, Publication→Issue, Magazine→Issue는 모두 다계층이지만, **호 단위 초기화는 전부 하나의 다이얼로그/마법사**다. publix는 "계층 설정"과 "호 단위 초기화"를 구분하지 않고 둘 다 분리 관리 화면으로 처리하고 있다.
4. **"생성 시점에 인계가 일어난다."** K4는 "시스템이 후속 태스크를 자동 배정", Fabasoft는 Task+선행작업+worklist, WoodWing은 Task 라우팅, Quark는 Save As에 Assign To. publix는 생성이 끝나면 시스템의 역할이 끝난다.
5. **"설정(admin)과 실행(편집 화면)의 분리."** 상용 공통: 템플릿·구조·권한의 **거버넌스는 admin**(WoodWing 시스템 관리자/Fabasoft Configuration/K4 Admin), **인스턴스 생성은 편집자 작업 UI**(Dossier/Create Issue/Start Workflow). publix는 인스턴스 생성마저 admin 화면에 배치해 이 분리가 역전되어 있다.

---

## 5. 개선방안 (논의용 방향 제안 — 구현 계획 아님)

### 5.1 "발행 단위 초기화 마법사" — 출판물 화면의 1-다이얼로그 초기화

사용자 가설대로, **publisher 화면(관리자 화면 아님)에서 하나의 다이얼로그**로 기획이 끝나도록 한다. 상용 패턴(Fabasoft Create Issue + WoodWing Dossier 인스턴스화)의 결합 형태:

```
[새 발행 만들기] 클릭
 ① 출판물 선택 또는 신규 생성 (BOOK/MAGAZINE에 따라 이후 필드 전환)
 ② 발행 단위 메타데이터 (판/쇄/ISBN 또는 권/호/표지일 · 마감일 · 부수)
 ③ 규격 확인 (재단 폭×높이·제본 — Edition에서 상속 예정 표시, 프리셋 선택 가능)
 ④ 구성 선택 (문서 템플릿 목록: 표지·서문·제1장… / 또는 "장 N개 자동" / 또는 기존 판에서 fork)
 ⑤ 담당 편집자 지정 (선택)
 → [생성] = Edition + Document(들) + Book(문서 배치)까지 단일 요청/트랜잭션
 → 완료 시 "1장 편집기 열기" 바로 연결
```

- 기존 자산의 재활용: fork 5단계 트랜잭션(WU-C09)이 이미 "Edition+Document+Book+placement 통합 복제"를 증명했다. 마법사는 **fork를 "빈 구성"으로 일반화**한 것에 가깝다.
- API 관점: 기존 엔드포인트의 조합을 클라이언트에서 순차 호출하는 방식(변경 최소) vs 통합 `POST /editions/initialize` 엔드포인트 방식 — 논의 필요.

### 5.2 권한 구조 정비 (최우선 — 이것이 안 되면 마법사도 무의미)

- **결함 A 해결(생성자 자동 부여):** Title 생성 시 생성자에게 해당 Title 스코프 EDITOR(+기본) RoleAssignment를 자동 부여한다. 상용에도 "만든 사람이 기본 소유" 관례가 있다(Canva/Quark의 개인 템플릿·Fabasoft workroom 생성자 권한). 또는 Title 생성 자체를 기획 권한 보유자로 제한 + 자동 부여.
- **결함 B/E 해결(UI 게이트 정렬):** Edition/Document/Book **생성 진입점과 상태 전이 UI를 publisher 화면으로 이동**한다. API 권한 게이트(assertTitleRole/assertEditionAction)는 이미 올바르게 설계되어 있으므로 **UI가 API 권한 모델을 따르게** 하면 된다(라우트 배치 변경, API 변경 최소).
- **논의 포인트 ①:** "기획"을 누가 하는가? — (a) EDITOR 역할에 기획 포함(현 매트릭스 유지), (b) PLANNER 역할 신설(상용의 Planning Access Profile·Editor-in-Chief에 대응), (c) ADMIN/OPERATOR만 유지(현 UI 실태). 상용 3사는 모두 (b)에 가깝다.

### 5.3 문서 템플릿 체계 + 규격 바인딩 개선

- **문서 템플릿:** "DocumentTemplate" 개념(규격·단 수·마스터·문단/문자 스타일·표지 프레임을 담은 seed `DocumentData`)을 도입하면 상용의 `.indd` 레이아웃 템플릿 역할을 하고, 마법사 ④에서 선택한다. publix의 강점(마스터·명명 스타일·스냅)이 템플릿에 그대로 실린다.
- **규격의 소스 오브 트루스 논의 포인트 ②:** (a) 현행 유지 — Edition 재단 사양이 규격의 시드(책등 계산과 일관) + **상속 사실을 문서 생성/마법사 UI에 명시**하고 Edition 재단 변경 시 하위 문서 규격 경고, (b) 상용식 — 규격을 문서 템플릿으로 이관하고 Edition은 인쇄 사양(책등 계산용)으로만 유지. (a)가 최소 변경이고 도메인적으로도 자연스럽다.
- **문서 생성 다이얼로그 개선:** 규격 프리뷰(상속받을 W×H) 표시 — 결함 B의 최소 처방.

### 5.4 플랫플랜 뷰 (북 패널 확장)

- Book + BookDocument.sortOrder + cachedPageRange가 이미 **사실상의 플랫플랜 데이터**다. 상용의 Publication Overview/Layout Planning처럼 발행단위 단위로 "문서×페이지 범위×담당×상태"를 보는 뷰는 **북 패널의 확장**으로 자연스럽다(신규 개념 불필요).
- 장(Chapter) 수준의 **예정 페이지 수** 필드는 Edition 수준에서 선택적으로(상용의 Expected Pages/Number of Pages).

### 5.5 인계 메커니즘

- 최소: 발행단위/문서 생성 시 **생성자·지정 편집자에게 "할 일" 카드**(publisher 화면) — K4 받은편지함의 최소 버전.
- 확장: 상태 전이 시 다음 역할 사용자에게 알림(WS 이미 있음 — 알림 채널로 재사용 가능).
- 논의 포인트 ③: 태스크 개념을 도입할 것인가(상용 표준), 상태+알림으로 충분한가(경량).

### 5.6 화면 구조 재편 방향

| 화면 | 현재 | 제안 방향 |
| :--- | :--- | :--- |
| Publisher `/` | Title 목록(+Title 생성) | Title→Edition→Document **계층형 브라우저**(마스터-디테일) + "새 발행 만들기" 마법사 |
| `/admin/*` | 자원+계정+권한+**Title/Edition/Document/Book CRUD 전부** | 자원(폰트·색·단위·프리셋)·계정·권한·**템플릿 관리**로 축소 — 상용의 admin/편집 분리 원칙 회복 |
| 편집기 | 문서 규격 다이얼로그 | 유지하되 템플릿 기반 생성이 규격을 올바르게 공급하면 "수정" 용도로만 |

### 5.7 우선순위(논의안)

1. **P0** — 권한/UI 게이트 정렬 + 생성자 자동 부여 (5.2) — 마법사의 전제 조건
2. **P0** — 발행 단위 초기화 마법사 (5.1) — 사용자 가설의 실체, 상용 표준 패턴
3. **P1** — 문서 템플릿 체계 + 규격 바인딩 표시 (5.3) — 마법사 ④단계의 재료
4. **P1** — 상태 전이 UI의 publisher 이동 (결함 E)
5. **P2** — 플랫플랜 뷰 (5.4), 인계/할 일 (5.5)

### 5.8 확정 결정 기록 (2026-12-21)

> 아래 9개 결정은 §5.1~§5.7의 "논의안" 중 미결 항목을 **최종 확정**한 것이다. §5.1~§5.7에 남아 있는 대안 서술(예: §5.3의 규격 소스 "a안 현행 유지")은 **본 결정이 우선**한다. 구현 착수는 별도 승인 후 진행하며, 본 기록은 방향성 확정이다.

| # | 결정 항목 | 확정 내용 | 근거 |
| :--- | :--- | :--- | :--- |
| 1 | 기획 주체 | **`PLANNER` 역할 신설** — VIEWER/EDITOR/REVIEWER/APPROVER/OUTPUT에 추가 | §5.2 · Fabasoft `Editor-in-Chief` 대응 |
| 2 | 규격 소스 | **문서 템플릿으로 이관** — 페이지 규격(폭×높이·단수·여백)은 문서 템플릿이 소유 | §5.3 · 상용 `.indd` 템플릿 패턴 |
| 3 | 마법사 범위 | **딥 초기화** — Edition + 문서 인스턴스화(구성 템플릿 기반) + Book 배치 + 편집자 배정까지 1트랜잭션 | §5.1 · WoodWing Dossier + Fabasoft Create Issue |
| 4 | Title 생성 권한 | **`PLANNER` + `ADMIN/OPERATOR`** | §5.2 · 상용 최상위 생성은 명명 역할 |
| 5 | 초기화 API | **통합 트랜잭션 엔드포인트** (`POST /editions/initialize` 계열) | §5.1 · 트랜잭션 경계·부분 생성 방지 |
| 6 | 구성 템플릿 | **별도 엔티티** — 문서 템플릿의 순서 목록 | §5.1 · Fabasoft Issue Type / WoodWing Dossier 템플릿 |
| 7 | Edition 재단 사양 | **인쇄 사양으로 재정의** — 제본·종이두께·책등 계산의 단일 소스로 유지, 페이지 규격은 템플릿이 소유 | §5.3 |
| 8 | 문서 템플릿 스코프 | **Title 단위 오버라이드 포함** — 업체 공용 + Title 전용 | §5.3 · 폰트/색상 오버라이드 패턴 계승 |
| 9 | 템플릿 작성 표면 | **편집기(문서 템플릿 "Save as Template") + publisher(구성 템플릿)** — 작성 권한 `PLANNER`(+`ADMIN/OPERATOR`), Admin은 거버넌스(삭제·승인·기본값)만 | §5.3 · InDesign `.indt` / WoodWing 체크인 |

**결정에 따른 파급(요약):**

- **권한 모델**: `DtpRole`에 `PLANNER` 추가 → 권한 평가기·워크플로 매트릭스·DTO·DB enum 확장(동일 단일 소스 체계).
- **Edition**: `trimWidthMm`/`trimHeightMm`은 "페이지 규격 상속" 용도에서 분리되어 **인쇄 사양(책등 계산)으로만** 사용. 기존 `buildMinimalDocumentData(edition.trim…)` 상속 로직은 템플릿 인스턴스화로 대체.
- **신규 엔티티 2종**: `DocumentTemplate`(씨앗 `DocumentData`) + `EditionCompositionTemplate`(문서 템플릿 순서 목록).
- **신규 진입점**: Publisher 화면 "새 발행 만들기" 딥 마법사 + 편집기 "템플릿으로 저장".
- **엔진 갭**: 문서 템플릿 인스턴스화는 fork식 문서 JSON 복제로 충분(**엔진 수정 불필요**). `duplicatePage`(일반 페이지 복제)는 "한 문서 내 페이지 반복" 템플릿이 필요할 때만 후속 보강(§5.3·§5.9).
- **우선순위 재도출**: §5.7의 "논의안" 순서는 본 결정 반영 시 계획 단계에서 재도출한다(문서 템플릿 체계가 규격소스가 되므로 P1→P0 격상).

---

## 6. 출처 및 신뢰도

- **publix 실태:** 전부 실코드 검증 — `apps/dtp/layout/src/routes/admin.tsx`(UI 게이트), `routes/_publisher*`(읽기 전용 확인), `components/{title,edition,document,book}/*-dialog.tsx`(폼 필드), `apps/dtp/api/src/modules/title/title.service.ts`(생성 무게이트·mine 필터), `edition/edition.service.ts`(EDITOR 게이트), `document/document.service.ts`+`placement-sync.ts`(규격 상속·A4 폴백).
- **WoodWing:** helpcenter.woodwing.com 공식 문서(Brand/Issue/Dossier/Tasks/Publication Overview/layout templates) + woodwing.github.io 통합 가이드(플래닝). "Layout Station"은 **현재 도움말에 존재하지 않음**(레이아웃 편집은 InDesign 전용으로 문서화).
- **vjoon K4:** K4 Content Portal 공식 도움말(Start Workflow·Finish Work·Query Panel Reference PDF) + vjoon.com 제품 페이지(K4 Admin 기능 — 단계별 도움말은 비공개, 제품 페이지 기반임을 명시) + vjoon 작성 Twixl 통합 가이드 PDF(호 설정 절차).
- **Fabasoft:** help.cloud.fabasoft.com 공식 사용자/관리자 도움말(Create Issue·Layout Planning·Tasks·Configuration) — 가장 완전한 단계 문서.
- **Quark:** 공식 사용자 가이드(Save As·Content Models) + Smart Content Designer 가이드(페이지네이션).
- **Adobe:** Adobe Helpx 공식(New Document·Book·어사인먼트·ICAP).
- **추론 표시:** K4의 규격-템플릿 관계("레이아웃=InDesign 문서"에서 도출), InDesign Book의 규격 비전파(공유 목록에 규격 부재에서 도출)는 문서가 명시하지 않아 추론으로 표기했다.
