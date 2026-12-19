import { LocalStorageProvider } from "@publix/dtp-storage";

export const storage = new LocalStorageProvider(
  process.env.STORAGE_BASE_DIR || "./storage-dtp",
);
