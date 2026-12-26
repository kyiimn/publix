import { Router } from "express";
import { OutputInfoService } from "./output-info.service";
import { OutputInfoController } from "./output-info.controller";

const service = new OutputInfoService();
const controller = new OutputInfoController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;
