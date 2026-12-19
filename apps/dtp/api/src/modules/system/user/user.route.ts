import { Router } from "express";
import { UserService } from "@/modules/admin/user/user.service";
import { SystemUserController } from "./user.controller";

const controller = new SystemUserController(new UserService());
const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;
