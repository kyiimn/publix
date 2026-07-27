import { Router } from "express";
import { PublishService } from "./publish.service";
import { PublishController } from "./publish.controller";

const service = new PublishService();
const controller = new PublishController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/next-pub-date", controller.getNextPubDate);
router.get("/:uid", controller.getByUid);
router.post("/generate-daily", controller.generateDaily);

export default router;