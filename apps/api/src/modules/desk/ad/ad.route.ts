import { Router } from "express";
import { AdService } from "./ad.service";
import { AdController } from "./ad.controller";

const service = new AdService();
const controller = new AdController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.post("/:uid/lock", controller.lock);
router.post("/:uid/unlock", controller.unlock);
router.delete("/:uid", controller.delete);

export default router;