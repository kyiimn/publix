import { Router } from "express";
import { DeptService } from "@/modules/admin/dept/dept.service";
import { SystemDeptController } from "./dept.controller";

const service = new DeptService();
const controller = new SystemDeptController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;