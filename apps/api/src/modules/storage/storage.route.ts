import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { FontInfoService } from "@/modules/admin/font-info/font-info.service";
import { StorageController } from "./storage.controller";

const fontInfoService = new FontInfoService();
const controller = new StorageController(fontInfoService);

/**
 * Storage file requests share the same `authenticate` middleware as all
 * other API routes so that an expired access_token is automatically rotated
 * via the refresh_token cookie (with in-flight dedup + grace cache).
 *
 * Frontend loads storage files via JS `fetch(..., { credentials: 'include' })`,
 * not browser-issued `@font-face` requests, so cookie-based refresh rotation
 * works the same way as regular API calls.
 */
const router = Router({ mergeParams: true });
router.use(authenticate);
router.get("/:type/:uid", controller.getFile);

export default router;