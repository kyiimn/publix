import { Router } from "express";
import { TextStylePresetService } from "./text-style-preset.service";
import { TextStylePresetController } from "./text-style-preset.controller";

const service = new TextStylePresetService();
const controller = new TextStylePresetController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.post("/reorder", controller.reorder);
router.delete("/:uid", controller.delete);

export default router;