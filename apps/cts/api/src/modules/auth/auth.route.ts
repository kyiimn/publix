import { Router } from "express";
import { AuthService } from "./auth.service";
import { AuthController } from "./auth.controller";
import { createAuthenticate } from "./auth.middleware";

const authService = new AuthService();
const controller = new AuthController(authService);
export const authenticate = createAuthenticate(authService);

const router = Router();

router.post("/login",           controller.login);
router.post("/logout",           controller.logout);
router.get("/me",                authenticate, controller.me);
router.post("/change-password",  authenticate, controller.changePassword);

export default router;