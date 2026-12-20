export { prisma } from "./lib/client.js";
export { isPrismaError } from "./lib/prisma-errors.js";
export { acquireAdvisoryLock, acquireDocumentContentLock } from "./lib/document-content-lock.js";
export {
  applyColorOverride,
  applyFontPolicy,
  resolveEffectiveResources,
  type EffectiveColor,
  type EffectiveFont,
  type EffectiveResources,
} from "./lib/resolve-effective-resources.js";
export { PrismaClient } from "./generated/client.js";
export * from "./generated/client.js";
