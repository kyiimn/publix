import { Router } from "express";
import { OutputPresetService } from "./output-preset.service";
import { OutputPresetController } from "./output-preset.controller";

const controller = new OutputPresetController(new OutputPresetService());
const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;
