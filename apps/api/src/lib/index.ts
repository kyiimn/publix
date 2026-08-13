export { prisma, isPrismaError } from "@paper-gen/db";
export { handleControllerError } from "./db-error";
export { HttpError } from "./http-error";
export { requireUser, requireScopeCompany, requireScopeMedia } from "./request-guards";
export {
  assertMediaOwnership,
  assertEditionOwnership,
  assertAdRegionOwnership,
  assertDeptOwnership,
  assertAdInfoOwnership,
  assertPageHeaderOwnership,
  assertPageTemplateOwnership,
  assertPageStructOwnership,
} from "./scope-assertions";