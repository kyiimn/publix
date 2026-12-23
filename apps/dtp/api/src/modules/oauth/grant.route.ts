import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { AgentGrantSelfController } from "./grant-self.controller";
import { AgentGrantService } from "./grant.service";

const service = new AgentGrantService();
const selfController = new AgentGrantSelfController(service);

const selfGrantRouter = Router();

selfGrantRouter.use(authenticate);
selfGrantRouter.get("/", selfController.list);
selfGrantRouter.delete("/:uid", selfController.remove);

export default selfGrantRouter;
