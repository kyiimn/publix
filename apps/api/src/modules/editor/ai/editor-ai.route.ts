import { Router } from "express";
import { EditorAiService } from "./editor-ai.service";
import { EditorAiController } from "./editor-ai.controller";

const service = new EditorAiService();
const controller = new EditorAiController(service);

const router = Router({ mergeParams: true });

router.get("/status", controller.getStatus);
router.post("/fit-text", controller.fitText);

export default router;