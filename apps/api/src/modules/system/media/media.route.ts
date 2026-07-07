import { Router } from "express";
import { MediaService } from "@/modules/admin/media/media.service";
import { SystemMediaController } from "./media.controller";

const service = new MediaService();
const controller = new SystemMediaController(service);

// List + create (no :mediaUid param — companyUid from URL via scopeCompany)
export const systemMediaListRouter = Router({ mergeParams: true });
systemMediaListRouter.get("/", controller.getAll);
systemMediaListRouter.post("/", controller.create);

// Single-item CRUD (:mediaUid resolved by validateSystemMediaScope middleware)
export const systemMediaItemRouter = Router({ mergeParams: true });
systemMediaItemRouter.get("/", controller.getByUid);
systemMediaItemRouter.patch("/", controller.update);
systemMediaItemRouter.delete("/", controller.delete);