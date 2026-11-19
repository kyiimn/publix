import { Router } from "express";
import { UserService } from "./user.service";
import { UserController } from "./user.controller";

const service = new UserService();
const controller = new UserController(service);

const router = Router({ mergeParams: true });

router.get("/check-loginId", controller.checkLoginId);
router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;