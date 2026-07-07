import { Router } from "express";
import { MediaService } from "./media.service";
import { MediaController } from "./media.controller";

const service = new MediaService();
const controller = new MediaController(service);

// List + create (no :mediaUid param — companyUid from JWT)
export const mediaListRouter = Router({ mergeParams: true });
mediaListRouter.get("/", controller.getAll);
mediaListRouter.post("/", controller.create);

// Single-item CRUD (:mediaUid resolved by validateMediaScope middleware)
export const mediaItemRouter = Router({ mergeParams: true });
mediaItemRouter.get("/", controller.getByUid);
mediaItemRouter.patch("/", controller.update);
mediaItemRouter.delete("/", controller.delete);