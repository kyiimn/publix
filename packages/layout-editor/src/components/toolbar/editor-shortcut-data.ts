/**
 * 단축키 도움말 데이터 — `docs/editor-manual.md` 16절 기반.
 *
 * 각 단축키의 `keys`는 키와 구분자 토큰의 배열로, `Kbd` 컴포넌트로 렌더링한다.
 * - 실제 키 (예: `'Ctrl'`, `'Z'`) → <Kbd> keycap
 * - `'+'` → 동시 조합 구분자 (회색 +)
 * - `'/'` → 대체 키 구분자 (회색 /)
 *
 * 예: `['Ctrl', '+', 'Z']` → <Kbd>Ctrl</Kbd> + <Kbd>Z</Kbd>
 *     `['Delete', '/', 'Backspace']` → <Kbd>Delete</Kbd> / <Kbd>Backspace</Kbd>
 */

/** 단축키 항목 — 키/구분자 배열과 동작 설명. */
export type ShortcutEntry = {
  /**
   * 키와 구분자 토큰 배열.
   * `'+'`는 동시 조합, `'/'`는 대체 키를 나타낸다.
   * 그 외 문자열은 개별 키 keycap으로 렌더링된다.
   */
  readonly keys: readonly string[];
  /** 동작 설명. */
  readonly action: string;
};

/** 단축키 카테고리 — 제목과 항목 목록. */
export type ShortcutCategory = {
  /** 카테고리 제목 (예: "전역"). */
  readonly title: string;
  /** 단축키 항목 목록. */
  readonly entries: readonly ShortcutEntry[];
};

/** 카테고리별 단축키 목록 — 도움말 Dialog 렌더링 순서. */
export const SHORTCUT_CATEGORIES: readonly ShortcutCategory[] = [
  {
    title: '전역',
    entries: [
      { keys: ['Esc'], action: '현재 동작 취소. 드래그/리사이즈/삽입 중이면 동작만 취소, 그 외는 모드 → 선택' },
      { keys: ['Ctrl', '+', 'F'], action: '찾기/바꾸기' },
      { keys: ['Ctrl', '+', 'Shift', '+', 'P'], action: '면 빠르게 추가 (활성 면 뒤)' },
      { keys: ['Ctrl', '+', '7'], action: '색인 항목 추가 (색인 패널 활성 시)' },
      { keys: ['Shift', '+', 'Ctrl', '+', 'Alt', '+', '['], action: '대화상자 없이 선택 텍스트 즉시 색인 추가' },
      { keys: ['Shift', '+', 'Ctrl', '+', 'Alt', '+', ']'], action: '선택 고유명사 성 뒤집기 즉시 색인 추가' },
      { keys: ['Ctrl', '+', '(누르고 있기)'], action: '모드별 보조키 (레이아웃 편집: 부모 변경, 그리기: 절대 배치)' },
      { keys: ['Ctrl', '+', 'Z'], action: '실행 취소' },
      { keys: ['Ctrl', '+', 'Shift', '+', 'Z'], action: '다시 실행' },
      { keys: ['Ctrl', '+', 'Y'], action: '다시 실행' },
      { keys: ['Ctrl', '+', '마우스 휠'], action: '줌 인/아웃' },
      { keys: ['Ctrl', '+', '='], action: '줌 인' },
      { keys: ['Ctrl', '+', '-'], action: '줌 아웃' },
      { keys: ['Ctrl', '+', '0'], action: '화면 맞춤' },
      { keys: ['Ctrl', '+', '1'], action: '100% 배율' },
      { keys: ['중간 마우스 드래그'], action: '캔버스 팬이동' },
      { keys: ['Delete', '/', 'Backspace'], action: '요소 삭제 대화상자 (레이아웃 요소 선택)' },
      { keys: ['Ctrl', '+', 'G'], action: '선택한 프레임 묶기' },
      { keys: ['Ctrl', '+', 'Shift', '+', 'G'], action: '선택한 묶음 풀기' },
      { keys: ['Ctrl', '+', 'Alt', '+', 'R'], action: '눈금자 표시 토글' },
      { keys: ['Ctrl', '+', '\\'], action: '우측 사이드바 접기/펼치기' },
      { keys: ['W'], action: '미리보기 모드 토글 (안내선·눈금자·스레드 연결선 일괄 숨김/복원)' },
      { keys: ['Tab'], action: '다음 요소로 이동. 레이아웃/일반 모드: 다음 프레임 단일 선택, 텍스트 편집 모드: 다음 단락 포커스 (순환)' },
      { keys: ['Shift', '+', 'Tab'], action: '이전 요소로 이동. 레이아웃/일반 모드: 이전 프레임 단일 선택, 텍스트 편집 모드: 이전 단락 포커스 (순환). 표 밖 단락 편집 중: 좌우 밀기 탭 삽입' },
    ],
  },
  {
    title: '도구 전환',
    entries: [
      { keys: ['V'], action: '선택 모드' },
      { keys: ['M'], action: '레이아웃 편집 모드' },
      { keys: ['T'], action: '텍스트 편집 모드' },
      { keys: ['I'], action: '이미지 편집 모드' },
      { keys: ['B'], action: '프레임 영역 그리기' },
      { keys: ['Shift', '+', 'B'], action: '제목 영역 그리기' },
      { keys: ['P'], action: '본문 영역 그리기' },
      { keys: ['Shift', '+', 'I'], action: '이미지 영역 그리기' },
      { keys: ['Shift', '+', 'T'], action: '표 영역 그리기' },
      { keys: ['L'], action: '선 그리기 (Shift: 수평/수직/45°)' },
    ],
  },
  {
    title: '텍스트 편집',
    entries: [
      { keys: ['←', '/', '→'], action: '커서 좌우 이동' },
      { keys: ['↑', '/', '↓'], action: '커서 위아래 이동' },
      { keys: ['Home', '/', 'End'], action: '줄 시작/끝' },
      { keys: ['Shift', '+', '방향키'], action: '선택 확장' },
      { keys: ['Ctrl', '+', '←', '/', '→'], action: '단어 단위 이동' },
      { keys: ['Shift', '+', 'Ctrl', '+', '←', '/', '→'], action: '단어 단위 선택' },
      { keys: ['Ctrl', '+', 'A'], action: '단락 전체 선택' },
      { keys: ['Ctrl', '+', 'C'], action: '텍스트 복사' },
      { keys: ['Ctrl', '+', 'X'], action: '텍스트 잘라내기' },
      { keys: ['Ctrl', '+', 'V'], action: '텍스트 붙여넣기 (서식 제거)' },
      { keys: ['Ctrl', '+', 'B'], action: '볼드 토글. 커서 상태: 이후 입력에 적용' },
      { keys: ['Ctrl', '+', 'I'], action: '이탤릭 토글. 커서 상태: 이후 입력에 적용' },
      { keys: ['Ctrl', '+', 'U'], action: '밑줄 토글. 커서 상태: 이후 입력에 적용' },
      { keys: ['Ctrl', '+', 'Shift', '+', 'X'], action: '취소선 토글. 커서 상태: 이후 입력에 적용' },
      { keys: ['Ctrl', '+', 'Shift', '+', 'O'], action: '외곽선 토글 (0.02em). 커서 상태: 이후 입력에 적용' },
      { keys: ['Ctrl', '+', 'Shift', '+', '.'], action: '글자 크기 확대 (표시 단위 1씩). 커서 상태: 이후 입력 값 증감' },
      { keys: ['Ctrl', '+', 'Shift', '+', ','], action: '글자 크기 축소 (표시 단위 1씩). 커서 상태: 이후 입력 값 증감' },
      { keys: ['Ctrl', '+', 'Alt', '+', 'Shift', '+', '['], action: '자간 증가 (표시 단위 1씩). 커서 상태: 이후 입력 값 증감' },
      { keys: ['Ctrl', '+', 'Alt', '+', 'Shift', '+', ']'], action: '자간 감소 (표시 단위 1씩). 커서 상태: 이후 입력 값 증감' },
      { keys: ['Ctrl', '+', 'Alt', '+', '['], action: '장평 증가 +0.01. 커서 상태: 이후 입력 값 증감' },
      { keys: ['Ctrl', '+', 'Alt', '+', ']'], action: '장평 감소 −0.01. 커서 상태: 이후 입력 값 증감' },
      { keys: ['Ctrl', '+', 'Alt', '+', 'Shift', '+', ','], action: '공백비율 증가 +0.01em. 커서 상태: 이후 입력 값 증감' },
      { keys: ['Ctrl', '+', 'Alt', '+', 'Shift', '+', '.'], action: '공백비율 감소 −0.01em. 커서 상태: 이후 입력 값 증감' },
      { keys: ['Enter'], action: '줄바꿈' },
      { keys: ['Shift', '+', 'Tab'], action: '좌우 밀기 탭 삽입 — 탭 이후 텍스트를 라인 우측 끝에 정렬 (바이라인 등). 표 셀 안에서는 미지원 (이전 셀로 이동)' },
      { keys: ['Esc'], action: '선택 해제 → 텍스트 편집 종료' },
    ],
  },
  {
    title: '레이아웃 편집',
    entries: [
      { keys: ['빈 영역 드래그'], action: '영역 선택' },
      { keys: ['Ctrl', '+', '클릭'], action: '다중 선택 토글' },
      { keys: ['Shift', '+', '드래그'], action: '축 고정 (수평/수직)' },
      { keys: ['Alt', '+', '드래그'], action: '프레임 복제' },
      { keys: ['Ctrl', '+', 'C'], action: '프레임 복사' },
      { keys: ['Ctrl', '+', 'X'], action: '프레임 잘라내기' },
      { keys: ['Ctrl', '+', 'V'], action: '프레임 붙여넣기 (클릭 배치)' },
      { keys: ['←', '/', '↑', '/', '→', '/', '↓'], action: '1단/1라인(정적), 1mm(절대) 이동' },
      { keys: ['Shift', '+', '방향키'], action: '10mm 이동(절대)' },
      { keys: ['Ctrl', '+', ']'], action: '앞으로' },
      { keys: ['Ctrl', '+', '['], action: '뒤로' },
      { keys: ['Ctrl', '+', 'Shift', '+', ']'], action: '맨 앞으로' },
      { keys: ['Ctrl', '+', 'Shift', '+', '['], action: '맨 뒤로' },
      { keys: ['(이동 중)', '+', 'Esc'], action: '취소 후 원래 위치로 복원' },
      { keys: ['Esc'], action: '선택 모드로 복귀' },
    ],
  },
  {
    title: '크기변경',
    entries: [
      { keys: ['코너 핸들 드래그'], action: '대각선 동시 크기변경' },
      { keys: ['Shift', '+', '코너'], action: '비례 제한 (절대, 비율 유지)' },
      { keys: ['(크기변경 중)', '+', 'Esc'], action: '취소 후 원래 크기로 복원' },
    ],
  },
  {
    title: '삽입(그리기)',
    entries: [
      { keys: ['Ctrl', '+', '(모드 활성화 시)'], action: '절대 배치' },
      { keys: ['Esc'], action: '선택 모드로 복귀' },
      { keys: ['(드래그 중)', '+', 'Esc'], action: '삽입 취소 (모드 유지)' },
    ],
  },
  {
    title: '표 편집',
    entries: [
      { keys: ['F5'], action: '셀 블록 모드 전환 (단일 → 범위 → 전체 → 단일)' },
      { keys: ['F7'], action: '현재 열 전체 선택' },
      { keys: ['F8'], action: '현재 행 전체 선택' },
      { keys: ['Esc'], action: '셀 블록 종료 + 텍스트 편집 모드 시 해당 셀 포커스' },
      { keys: ['←', '/', '↑', '/', '→', '/', '↓'], action: '셀 이동 (병합 셀 건너뜀)' },
      { keys: ['Alt', '+', '←', '/', '→'], action: '열 너비 1mm 리사이즈' },
      { keys: ['Alt', '+', '↑', '/', '↓'], action: '행 높이 1mm 리사이즈' },
      { keys: ['Ctrl', '+', 'Alt', '+', '↑'], action: '위쪽에 행 추가' },
      { keys: ['Ctrl', '+', 'Alt', '+', '↓'], action: '아래쪽에 행 추가' },
      { keys: ['Ctrl', '+', 'Alt', '+', '←'], action: '왼쪽에 열 추가' },
      { keys: ['Ctrl', '+', 'Alt', '+', '→'], action: '오른쪽에 열 추가' },
      { keys: ['M'], action: '셀 병합/해제 토글' },
      { keys: ['W'], action: '선택 영역 열 너비 균등 분할' },
      { keys: ['H'], action: '선택 영역 행 높이 균등 분할' },
      { keys: ['Tab'], action: '다음 셀 단락으로 포커스 이동 (텍스트 편집 중). 마지막 셀에서 표 밖으로 빠져나감' },
      { keys: ['Shift', '+', 'Tab'], action: '이전 셀 단락으로 포커스 이동 (텍스트 편집 중). 첫 셀에서 표 밖으로 빠져나감' },
    ],
  },
] as const;