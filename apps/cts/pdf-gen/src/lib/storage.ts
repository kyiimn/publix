import { fileURLToPath } from 'node:url';
import { LocalStorageProvider } from '@publix/cts-storage';

const DEFAULT_BASE_DIR = fileURLToPath(new URL('../../../../../storage', import.meta.url));

export const storage = new LocalStorageProvider(
  process.env.STORAGE_BASE_DIR || DEFAULT_BASE_DIR,
);
