import { Router } from "express";
import { DeptService } from "./dept.service";
import { DeptController } from "./dept.controller";

const controller = new DeptController(new DeptService());
const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;
