import { Router } from "express";
import { authService } from "./auth.service";
import { AuthController } from "./auth.controller";
import { createAuthenticate } from "./auth.middleware";

const controller = new AuthController(authService);
export const authenticate = createAuthenticate(authService);

const router = Router();

router.post("/login", controller.login);
router.post("/refresh", controller.refresh);
router.post("/logout", authenticate, controller.logout);
router.get("/me", authenticate, controller.me);
router.post("/change-password", authenticate, controller.changePassword);

export default router;
