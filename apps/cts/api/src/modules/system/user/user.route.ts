import { Router } from "express";
import { UserService } from "@/modules/admin/user/user.service";
import { SystemUserController } from "./user.controller";

const service = new UserService();
const controller = new SystemUserController(service);

const router = Router({ mergeParams: true });

router.get("/check-loginId", controller.checkLoginId);
router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;