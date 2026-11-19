import { Router } from "express";
import { ColorInfoService } from "../../admin/color-info/color-info.service";
import { ColorInfoController } from "./color-info.controller";

const service = new ColorInfoService();
const controller = new ColorInfoController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;