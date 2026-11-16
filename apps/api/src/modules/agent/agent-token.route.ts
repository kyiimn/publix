import { Router } from "express";
import { AgentTokenController } from "./agent-token.controller";

const controller = new AgentTokenController();

const router = Router();

router.post("/token", controller.issue);

export default router;
