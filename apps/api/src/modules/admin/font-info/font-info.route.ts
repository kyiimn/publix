import { Router } from "express";
import { FontInfoService } from "./font-info.service";
import { FontInfoController } from "./font-info.controller";

const service = new FontInfoService();
const controller = new FontInfoController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;