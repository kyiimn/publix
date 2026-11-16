import { Router } from "express";
import { AgentCredentialService } from "./agent-credential.service";
import { AgentCredentialController } from "./agent-credential.controller";

const service = new AgentCredentialService();
const controller = new AgentCredentialController(service);

const router = Router();

router.get("/", controller.list);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.remove);

export default router;
