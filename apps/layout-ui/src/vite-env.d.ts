/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_ORIGIN: string;
  readonly VITE_BASE_PATH: string;
  /** 편집기 속성 설정 UI 모드. `'panel'`(우측 패널, 기본) 또는 `'toolbar'`(상/하단 툴바). */
  readonly VITE_EDITOR_PROPERTY_TYPE?: 'panel' | 'toolbar';
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}