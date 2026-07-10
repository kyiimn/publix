import { Router } from "express";
import { storageAuth } from "@/modules/auth/auth.route";
import { FontInfoService } from "@/modules/admin/font-info/font-info.service";
import { StorageController } from "./storage.controller";

const fontInfoService = new FontInfoService();
const controller = new StorageController(fontInfoService);

const router = Router({ mergeParams: true });
router.use(storageAuth);
router.get("/:type/:uid", controller.getFile);

export default router;