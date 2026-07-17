import { Router } from "express";
import { AdInfoService } from "./ad-info.service";
import { AdInfoController } from "./ad-info.controller";

const service = new AdInfoService();
const controller = new AdInfoController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;