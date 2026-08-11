# apps/api — STORAGE

> File storage subsystem for the API server. Persists binary assets (fonts, templates,
> images) on the local filesystem behind a provider interface, and serves them back
> through authenticated HTTP routes.

| Source | Reference |
| ------ | --------- |
| Module code | `src/modules/storage/` |
| HTTP contract | [`ENDPOINT.md#storage`](#endpoints) |
| Auth contract | [`AUTH.md`](./AUTH.md) |
| Architecture | [`ARCHITECTURE.md`](./ARCHITECTURE.md) |
| Env vars | `.env.example` (`STORAGE_BASE_DIR`) |

---

## 1. 책임 범위

Storage 모듈은 다음만 담당한다.

- **파일 영속화** — `Buffer` 입력을 받아 디스크에 저장하고, 상대 경로(`relativePath`)를 반환.
- **파일 조회 / 삭제** — `relativePath` 키로 절대 경로 해석, `Buffer` 읽기, 디스크에서 제거.
- **확장자 화이트리스트 검증** — 파일 타입별 허용 확장자 강제.
- **파일 서빙** — 인증된 사용자에게 `GET /storage/:type/:uid`로 바이너리 응답.

> **하지 않는 것** — 비즈니스 검증 (회사 소유권, 이름 중복, 메타데이터)은 **service 레이어**가 담당한다.
> Storage 모듈은 "디스크 어디에 / 어떻게 적을지"만 알고, "누가 / 왜"는 모른다.

---

## 2. 디렉터리 구조

```
src/modules/storage/
├── index.ts                # 공개 surface + storage 싱글톤
├── storage-provider.ts     # IStorageProvider 인터페이스 + LocalStorageProvider 구현 + 헬퍼
├── storage.controller.ts   # GET /storage/:type/:uid 핸들러 (인증 후 바이너리 응답)
└── storage.route.ts        # Express 라우터 + DI 와이어링

# 연관 파일 (storage 모듈 외부)
src/modules/auth/auth.middleware.ts        # authenticate 미들웨어 (쿠키 기반 + 자동 Refresh Rotation)
src/modules/admin/font-info/                # 폰트 업로드 (multer → storage.save)
src/modules/planner/page-template/          # 템플릿 JSON 저장 (storage.save)
```

---

## 3. 아키텍처

```
┌──────────────────────────────────────────────────────────┐
│  HTTP Layer                                               │
│  storage.route.ts  →  storage.controller.ts               │
│  (authenticate)            (Zod 파싱 + 디스패치)            │
├──────────────────────────────────────────────────────────┤
│  Service Layer (storage 모듈 외부의 도메인 서비스)          │
│  FontInfoService / PageTemplateService                    │
│  - 권한 체크, DB 트랜잭션, 메타데이터 갱신                   │
│  - storage.save / read / delete 호출                       │
├──────────────────────────────────────────────────────────┤
│  Storage Module (IStorageProvider)                         │
│  LocalStorageProvider  ─  node:fs/promises                │
│  (path strategy, extension validation)                    │
└──────────────────────────────────────────────────────────┘
```

의존성 방향: `route → controller → {FontInfoService | PageTemplateService} → storage`
**Storage 모듈 자체에는 비즈니스 로직이 없다** — 호출자가 권한 / 메타데이터를 모두 결정한 뒤 `storage.save(...)`만 호출한다.

---

## 4. 환경 변수

| 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `STORAGE_BASE_DIR` | `<project_root>/storage` (apps/api 기준 4단계 상위) | 파일이 저장될 루트 디렉터리. 첫 쓰기 시 `mkdir -p`로 자동 생성됨 |

```bash
# .env.example 발췌
# File storage — local directory for uploaded files (fonts, images, etc.).
# Defaults to ./storage relative to the project root if unset.
STORAGE_BASE_DIR=""
```

`index.ts`의 `DEFAULT_BASE_DIR`는 `apps/api/src/modules/storage/index.ts` 기준
`../../../../storage` (즉 `<repo_root>/storage`) 이다.

---

## 5. 공개 API

### 5.1 진입점 — `@/modules/storage`

```ts
// src/modules/storage/index.ts
import { storage, LocalStorageProvider, getExtension } from "@/modules/storage";
import type { IStorageProvider } from "@/modules/storage";
```

| Export | 용도 |
| --- | --- |
| `storage` | **`STORAGE_BASE_DIR`로 초기화된 `LocalStorageProvider` 싱글톤**. 모든 일반 호출이 이 인스턴스를 사용한다. |
| `LocalStorageProvider` | 새 인스턴스를 직접 만들고 싶을 때 (테스트, 다른 baseDir) |
| `IStorageProvider` | 인터페이스 타입 — 테스트에서 mock 작성 시 |
| `getExtension(filename)` | 파일명에서 확장자 추출 (소문자, dot 제거). 폰트 / 템플릿 service가 업로드 전 정규화할 때 사용. |

> **규칙** — 일반 코드에서는 `storage` 싱글톤을 import 한다. `new LocalStorageProvider(...)`는
> 테스트 외에는 만들지 않는다.

### 5.2 `IStorageProvider` 인터페이스

```ts
export interface IStorageProvider {
  save(
    fileType: string,
    companyUid: string,
    uid: string,
    data: Buffer,
    extension: string,   // dot 없음: "ttf", "otf", "json"
  ): Promise<string>;    // → relativePath

  getPath(relativePath: string): string;          // → absolute path
  read(relativePath: string): Promise<Buffer>;    // @throws HttpError 404 FILE_NOT_FOUND
  delete(relativePath: string): Promise<void>;    // missing file = no-op (warn 로그)

  validateExtension(fileType: string, extension: string): void;
  // @throws HttpError 400 INVALID_EXTENSION (또는 INVALID_FILE_TYPE)
}
```

| 메서드 | 책임 | 실패 시 |
| --- | --- | --- |
| `save` | 디렉터리 생성 후 파일 쓰기, relativePath 반환 | `HttpError 400 INVALID_EXTENSION` / `INVALID_FILE_TYPE` |
| `getPath` | baseDir + relativePath → 절대 경로. throw 없음 | — |
| `read` | 절대 경로에서 `readFile` | `HttpError 404 FILE_NOT_FOUND` (모든 readFile 에러를 단일 코드로 정규화) |
| `delete` | `unlink` 시도. ENOENT는 경고 로그만 남기고 성공 처리 | — (멱등) |
| `validateExtension` | 화이트리스트 검증. service에서 미리 호출해 DB insert 전에 실패시킬 수 있음. | `HttpError 400` |

### 5.3 Path 전략

`storage-provider.ts`의 `PATH_STRATEGIES` 레지스트리가 파일 타입별 경로 규칙을 결정한다.

| `fileType` | `partitionByDate` | 디스크 경로 |
| --- | --- | --- |
| `font` | `false` | `font/{companyUid}/{uid}.{ext}` |
| `template` | `false` | `template/{companyUid}/{uid}.json` |
| `image` | `true` | `image/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{ext}` |

**규칙**

- `{uid}`는 도메인 엔티티의 UUID (예: `FontInfo.uid`).
- `{companyUid}`는 요청자의 회사 UID — 서비스 레이어가 JWT에서 추출해 주입.
- `{ext}`는 호출자가 넘긴 `extension` (소문자, dot 없음).
- 새 파일 타입을 추가할 때는 `PATH_STRATEGIES`에 등록 + `validateExtension`에 화이트리스트 추가.

### 5.4 확장자 화이트리스트

`validateExtension`이 강제하는 허용 확장자.

| `fileType` | 허용 확장자 | 비허용 시 |
| --- | --- | --- |
| `font` | `.ttf`, `.otf` | `400 INVALID_EXTENSION` |
| `template` | `.json` | `400 INVALID_EXTENSION` |
| `image` | (미구현 — 추가 시 작성) | `400 INVALID_EXTENSION` |

> `getExtension("Foo.TTF")` → `"ttf"` (소문자 정규화). 검증은 항상 lowercase 비교.

---

## 6. 호출 패턴 (Service 레이어)

### 6.1 폰트 업로드 — `FontInfoService.create`

```ts
// src/modules/admin/font-info/font-info.service.ts
import { storage, getExtension } from "@/modules/storage";

const extension = getExtension(file?.originalName ?? fileName);
storage.validateExtension("font", extension);   // ← DB insert 전에 검증

const fontInfo = await prisma.fontInfo.create({ /* 메타데이터 */ });

if (file) {
  // uid는 Prisma가 생성한 UUID. 파일명은 uid.{ext}.
  const relativePath = await storage.save("font", companyUid, fontInfo.uid, file.buffer, extension);
  // → "font/<companyUid>/<uid>.ttf"
}
```

흐름 요약:
1. 컨트롤러가 multer로 `multipart/form-data` 파싱 (메모리 스토리지, 50 MB 제한).
2. service가 확장자 화이트리스트 통과 확인.
3. DB에 `FontInfo` 레코드 생성 (uid 발급).
4. 발급된 uid로 `storage.save("font", ...)` 호출.
5. 폰트 파일은 **생성 후 교체 불가** — `update`는 메타데이터만 변경.

### 6.2 페이지 템플릿 — `PageTemplateService.create / update`

```ts
// src/modules/planner/page-template/page-template.service.ts
import { storage } from "@/modules/storage";

const jsonBuffer = Buffer.from(JSON.stringify(dto.documentData), "utf-8");
const relativePath = await storage.save("template", companyUid, entity.uid, jsonBuffer, "json");
// → "template/<companyUid>/<uid>.json"
```

특징:
- 파일은 `JSON.stringify(dto.documentData)`로 직렬화된 UTF-8 Buffer.
- `update`에서 `documentData`가 전달되면 같은 경로에 **덮어쓰기** (revision 관리 없음).
- `delete`는 `storage.delete(...)` 실패 시 `warn` 로그만 남기고 DB 레코드는 삭제 진행.

### 6.3 파일 서빙 — `StorageController.getFile`

```
GET /storage/:type/:uid
  → authenticate 미들웨어 (access_token 쿠키, 만료 시 refresh_token 자동 갱신)
  → controller.getFile
     ├── type 화이트리스트 검증 (font | template)
     ├── uidParamSchema.parse(req.params)
     ├── resolver(type) 호출 → { buffer, mimeType, fileName }
     └── 200 + Content-Type / Content-Disposition / Cache-Control 헤더
```

`StorageController` 내부의 `RESOLVERS` 맵은 `type` → 파일 메타데이터 조회 함수를 등록한다.

| `type` | Resolver | MIME | 디스크 경로 |
| --- | --- | --- | --- |
| `font` | `FontInfoService.getFile` | `font/ttf` / `font/otf` | `font/{companyUid}/{uid}.{ext}` |
| `template` | (private) `_getTemplateFile` | `application/json` | `template/{companyUid}/{uid}.json` |

> **보안** — `companyUid`는 JWT에서만 추출 (`requireUser(req).companyUid`). URL로 받지 않으므로
> 다른 회사의 파일에는 절대 접근할 수 없다. resolver 안에서 추가로 `companyUid` 검증을 한다
> (e.g. `FontInfoService.getByUid`가 `fontInfo.companyUid !== companyUid`이면 404).

---

## 7. HTTP 엔드포인트

자세한 응답 스키마 / 상태 코드는 [`ENDPOINT.md`](./ENDPOINT.md) § Storage 참조.

| Method | Path | Auth | 설명 |
| --- | --- | --- | --- |
| `GET` | `/storage/:type/:uid` | `authenticate` | 저장된 파일 바이너리 응답 (`Content-Type: font/ttf` 등) |

| 상태 코드 | 에러 코드 | 조건 |
| --- | --- | --- |
| `200` | — | 파일 응답 |
| `400` | `INVALID_STORAGE_TYPE` | 지원하지 않는 `type` 값 |
| `400` | `INVALID_UUID` (Zod) | `uid`가 UUID 형식이 아님 |
| `401` | `UNAUTHORIZED` | access/refresh 토큰 모두 없음 또는 무효 |
| `404` | `NOT_FOUND` | 엔티티가 없거나 다른 회사의 소유 |
| `404` | `FILE_NOT_FOUND` | DB 레코드는 존재하나 디스크에 파일이 없음 |
| `500` | — | 기타 readFile 실패 등 |

**응답 헤더**

```
Content-Type:        font/ttf | font/otf | application/json
Content-Disposition: inline; filename="<originalFileName>"
Cache-Control:       private, max-age=3600
```

---

## 8. 인증 — `authenticate` 미들웨어

> `/storage/*` 경로는 다른 API 라우트와 동일한 `authenticate` 미들웨어를 사용합니다.
> 프론트엔드는 `fetch(..., { credentials: 'include' })`로 storage 파일을 로드하므로,
> access_token이 만료되면 refresh_token 쿠키로 자동 갱신(in-flight dedup + grace cache)이 수행됩니다.

인증 순서:
1. `Cookie: access_token=<jwt>` — `verifyAccessToken`으로 검증. 성공 시 `req.user` 설정.
2. access_token 무효/만료 시 `Cookie: refresh_token=<jwt>` — `authService.refresh()`로 토큰 로테이션. 새 access/refresh 토큰을 쿠키에 재설정 후 `req.user` 설정.
3. 둘 다 실패하면 `clearCookie: access_token / refresh_token` + `401 UNAUTHORIZED`.

자세한 흐름은 [`AUTH.md`](./AUTH.md) § 4.2 API 요청 플로우 참조.

---

## 9. 구현 규칙 (Do / Don't)

### Do

- **싱글톤을 사용한다** — `import { storage } from "@/modules/storage"`.
- **경로 키는 `relativePath`만 DB / 응답에 저장** — 절대 경로를 외부에 노출하지 않는다.
- **확장자 검증은 service 레이어에서 `storage.validateExtension`을 명시적으로 호출** —
  DB insert 전에 실패해야 트랜잭션 정합성이 깨지지 않는다.
- **삭제는 멱등** — 파일이 이미 없어도 성공으로 본다 (`unlink` 실패 시 `warn` 로그).
- **회사 경계는 항상 service에서 강제** — `requireUser(req).companyUid`로 받은 값을 path segment로만 사용하고, URL에서 받지 않는다.
- **파일 쓰기 후 `logger.log("File saved", { ... })`로 추적** — `companyUid` / `uid` / `relativePath`만 로그. 파일 내용 / PII 금지.
- **새 파일 타입 추가 시** `PATH_STRATEGIES` + `validateExtension` + `StorageController`의 `_resolvers` 세 곳을 **한꺼번에** 갱신.

### Don't

- **storage 모듈에서 Prisma / DTO / HttpError 외 다른 도메인 의존을 가져오지 않는다.**
  storage는 디스크 어댑터일 뿐.
- **컨트롤러에서 절대 경로를 직접 만들지 않는다** — 항상 `storage.getPath` / `read` / `delete` 경유.
- **확장자 검증을 controller에서 하지 않는다** — service가 도메인 맥락에서 판단 (`storage.validateExtension` 호출).
- **`as any` / `unknown` 캐스팅으로 우회하지 않는다** — `Buffer` 그대로, `string` 그대로.
- **디렉터리 생성을 service에서 직접 하지 않는다** — `storage.save`가 내부에서 `mkdir -p` 한다.
- **`process.env` 외의 방식으로 baseDir을 주입하지 않는다** — `STORAGE_BASE_DIR` 단일 출처.
- **로그에 파일 내용 / 사용자 토큰 / 원본 파일명(개인정보 가능성)을 남기지 않는다** —
  `uid`와 `relativePath`만 로그.
- **cloud storage (S3 등)로 무리하게 추상화하지 않는다** — `IStorageProvider`는 존재하지만
  현재 구현은 `LocalStorageProvider` 하나. 추가 시 인터페이스를 채우는 새 클래스를 만들고
  `index.ts`의 `storage` 인스턴스만 교체한다.

---

## 10. 에러 처리

| 발생 위치 | 패턴 | 비고 |
| --- | --- | --- |
| `validateExtension` | `HttpError(400, ..., "INVALID_EXTENSION")` | 메시지에 허용 확장자 명시 |
| `save` (unknown fileType) | `HttpError(400, ..., "INVALID_FILE_TYPE")` | `PATH_STRATEGIES` 미등록 |
| `read` (any error) | `HttpError(404, "File not found on storage", "FILE_NOT_FOUND")` | 모든 readFile 에러를 단일 코드로 정규화 |
| `delete` (any error) | `warn` 로그 후 **throw 하지 않음** | 멱등 — 호출자가 delete 실패로 DB 정합성이 깨지지 않게 한다 |
| `mkdir` / `writeFile` 실패 | uncaught → global error handler가 `500` | 시스템 레벨 문제만 도달 |

> **멱등성 보장** — `delete`는 호출자가 여러 번 호출해도 안전하다.
> `page-template.service.ts`의 `delete`는 `storage.delete` 실패 시 `warn`만 남기고
> DB row를 삭제한다 — 파일 누락이 도메인 정합성을 깨면 안 되기 때문.

---

## 11. 새 파일 타입 추가 체크리스트

예: `image` 타입을 활성화하려면:

1. **`storage-provider.ts`**
   - [ ] `PATH_STRATEGIES.image` 항목이 이미 있는지 확인 (현재는 등록만 되어 있고 `validateExtension` 미구현).
   - [ ] `validateExtension`에 `image` 화이트리스트 분기 추가 (`IMAGE_EXTENSIONS`).
2. **DB 스키마** — 별도 `Image` 모델이 이미 존재 (`schema.prisma`). 필요한 컬럼이 있는지 확인.
3. **service** — 이미지 도메인 service에서 `storage.save("image", companyUid, imageUid, buffer, "png")` 호출.
4. **`storage.controller.ts`**
   - [ ] `_resolvers`에 `image` 키 + 리졸버 추가.
   - [ ] `_validTypes`는 `_resolvers` 키에서 자동 생성되므로 추가 작업 없음.
5. **문서** — 이 파일 § 5.3 / § 6 표 / § 7 상태 코드에 image 추가.
6. **테스트** — `vitest`로 `save → getPath → read → delete` 라운드트립 검증.
7. **타입체크** — `pnpm typecheck` 통과 확인.

---

## 12. 운영 / 배포 노트

- **컨테이너 배포 시** — `STORAGE_BASE_DIR`을 **볼륨 마운트 경로**로 설정. 이미지는 stateless로 둘 수 없으므로
  `/var/lib/paper-gen/storage` 같은 영구 볼륨이 필수. 컨테이너 재시작 시 데이터 손실.
- **백업** — `STORAGE_BASE_DIR` 전체를 스냅샷. `font/` / `template/` 두 디렉터리가 핵심.
  DB는 별도, 스토리지는 별도 백업.
- **권한** — Node 프로세스가 `STORAGE_BASE_DIR`에 `rwx` 가능해야 함. `mkdir -p`가 자동 생성하지만
  상위 디렉터리는 미리 존재해야 함.
- **디스크 용량** — `font`는 저용량 (회사당 수십 개), `image`는 `yyyy/MM/dd` 파티션으로 분산.
  오래된 image는 별도 정리 cron 필요할 수 있음.
- **HTTPS** — `secure: true` 쿠키 사용 시 `NODE_ENV=production`에서만 활성. 로컬 http 개발에서는 자동 해제.

---

## 13. 관련 문서

- [`ENDPOINT.md`](./ENDPOINT.md) § Storage — HTTP 응답 스키마
- [`AUTH.md`](./AUTH.md) § 4.2 API 요청 플로우 (authenticate 미들웨어) — `/storage/*`도 동일한 인증 흐름 사용
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — 모듈 / 레이어 규칙, DI 패턴
- [`RULES.md`](../../RULES.md) — TypeScript strict, logger, DTO 규칙
- [`/AGENTS.md`](../../AGENTS.md) — 패키지 구조, 명령어
