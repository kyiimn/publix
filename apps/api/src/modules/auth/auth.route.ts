import { Router } from "express";
import { AuthService } from "./auth.service";
import { AuthController } from "./auth.controller";
import { createAuthenticate } from "./auth.middleware";
import { createStorageAuth } from "./storage-auth.middleware";

const authService = new AuthService();
const controller = new AuthController(authService);
export const authenticate = createAuthenticate(authService);
export const storageAuth = createStorageAuth(authService);

const router = Router();

router.post("/login",           controller.login);
router.post("/refresh",         controller.refresh);
router.post("/logout",           controller.logout);
router.post("/storage-cookie",  authenticate, controller.storageCookie);
router.get("/me",                authenticate, controller.me);

export default router;