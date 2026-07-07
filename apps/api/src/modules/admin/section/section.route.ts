import { Router } from "express";
import { SectionService } from "./section.service";
import { SectionController } from "./section.controller";

const service = new SectionService();
const controller = new SectionController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;