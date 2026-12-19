import { Router } from "express";
import { UnitService } from "./unit.service";
import { UnitController } from "./unit.controller";

const controller = new UnitController(new UnitService());
const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;
