import { LocalStorageProvider } from '@publix/cts-storage';

const DEFAULT_BASE_DIR = new URL('../../../../../storage', import.meta.url).pathname;

export const storage = new LocalStorageProvider(
  process.env.STORAGE_BASE_DIR || DEFAULT_BASE_DIR,
);