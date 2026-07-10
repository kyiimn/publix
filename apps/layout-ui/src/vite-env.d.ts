/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_ORIGIN: string;
}

declare namespace NodeJS {
  interface ProcessEnv {
    VITE_API_ORIGIN?: string;
  }
}