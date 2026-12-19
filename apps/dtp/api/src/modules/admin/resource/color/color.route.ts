import { Router } from "express";
import { ColorService } from "./color.service";
import { ColorController } from "./color.controller";

const controller = new ColorController(new ColorService());
const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;
