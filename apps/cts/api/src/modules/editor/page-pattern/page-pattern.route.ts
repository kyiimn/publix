import { Router } from "express";
import { PagePatternService } from "./page-pattern.service";
import { PagePatternController } from "./page-pattern.controller";

const service = new PagePatternService();
const controller = new PagePatternController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;