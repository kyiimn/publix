import { Router } from "express";
import { MediaService } from "./media.service";
import { MediaController } from "./media.controller";

const service = new MediaService();
const controller = new MediaController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.post("/", controller.create);
router.get("/:uid", controller.getByUid);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;