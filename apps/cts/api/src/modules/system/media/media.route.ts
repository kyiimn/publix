import { Router } from "express";
import { MediaService } from "@/modules/admin/media/media.service";
import { MediaAiService } from "@/modules/admin/media/media-ai.service";
import { MediaAiModelsService } from "@/modules/admin/media/media-ai-models.service";
import { SystemMediaController } from "./media.controller";
import { SystemMediaAiController } from "./media-ai.controller";
import { SystemMediaAiModelsController } from "./media-ai-models.controller";

const service = new MediaService();
const controller = new SystemMediaController(service);

const aiService = new MediaAiService();
const aiController = new SystemMediaAiController(aiService);

const aiModelsService = new MediaAiModelsService();
const aiModelsController = new SystemMediaAiModelsController(aiModelsService);

export const systemMediaListRouter = Router({ mergeParams: true });
systemMediaListRouter.get("/", controller.getAll);
systemMediaListRouter.post("/", controller.create);

export const systemMediaItemRouter = Router({ mergeParams: true });
systemMediaItemRouter.get("/", controller.getByUid);
systemMediaItemRouter.patch("/", controller.update);
systemMediaItemRouter.delete("/", controller.delete);

systemMediaItemRouter.get("/ai", aiController.getByUid);
systemMediaItemRouter.put("/ai", aiController.upsertByUid);
systemMediaItemRouter.get("/ai/models", aiModelsController.getModels);