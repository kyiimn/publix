import { Router } from "express";
import { prisma } from "@/lib/db";
import { AuthRepository } from "../persistence/auth.repository";
import { AuthService } from "../../application/auth.service";
import { AuthController } from "./auth.controller";
import { createAuthenticate } from "./auth.middleware";

const repository = new AuthRepository(prisma);
export const authService = new AuthService(repository);
const controller = new AuthController(authService);
export const authenticate = createAuthenticate(authService);

const router = Router();

router.post("/login",   controller.login);
router.post("/refresh", controller.refresh);
router.post("/logout",  controller.logout);
router.get("/me",       authenticate, controller.me);

export default router;