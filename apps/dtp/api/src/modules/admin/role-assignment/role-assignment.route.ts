import { Router } from "express";
import { RoleAssignmentService } from "./role-assignment.service";
import { RoleAssignmentController } from "./role-assignment.controller";

const controller = new RoleAssignmentController(new RoleAssignmentService());
const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;
