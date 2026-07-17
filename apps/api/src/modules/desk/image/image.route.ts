import { Router } from "express";
import { ImageService } from "./image.service";
import { ImageController } from "./image.controller";

const service = new ImageService();
const controller = new ImageController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.post("/:uid/lock", controller.lock);
router.post("/:uid/unlock", controller.unlock);
router.delete("/:uid", controller.delete);

export default router;