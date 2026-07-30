import { Router } from "express";
import { MediaService } from "./media.service";
import { MediaController } from "./media.controller";
import { MediaAiService } from "./media-ai.service";
import { MediaAiController } from "./media-ai.controller";
import { MediaAiModelsService } from "./media-ai-models.service";
import { MediaAiModelsController } from "./media-ai-models.controller";

const service = new MediaService();
const controller = new MediaController(service);

const aiService = new MediaAiService();
const aiController = new MediaAiController(aiService);

const aiModelsService = new MediaAiModelsService();
const aiModelsController = new MediaAiModelsController(aiModelsService);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.post("/", controller.create);
router.get("/:uid", controller.getByUid);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

router.get("/:uid/ai", aiController.getByUid);
router.put("/:uid/ai", aiController.upsertByUid);
router.get("/:uid/ai/models", aiModelsController.getModels);

export default router;