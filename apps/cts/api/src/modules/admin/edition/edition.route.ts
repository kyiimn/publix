import { Router } from "express";
import { EditionService } from "./edition.service";
import { EditionController } from "./edition.controller";

const service = new EditionService();
const controller = new EditionController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;