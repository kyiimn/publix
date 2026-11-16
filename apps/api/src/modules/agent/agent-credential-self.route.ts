import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { AgentCredentialService } from "./agent-credential.service";
import { AgentCredentialSelfController } from "./agent-credential-self.controller";

const service = new AgentCredentialService();
const controller = new AgentCredentialSelfController(service);

const router = Router();

router.use(authenticate);
router.get("/", controller.list);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.remove);

export default router;
