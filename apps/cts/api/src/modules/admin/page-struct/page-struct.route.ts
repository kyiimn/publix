import { Router } from "express";
import { PageStructService } from "./page-struct.service";
import { PageStructController } from "./page-struct.controller";

const service = new PageStructService();
const controller = new PageStructController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;