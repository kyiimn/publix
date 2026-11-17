import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { AgentGrantController } from "./grant.controller";
import { AgentGrantSelfController } from "./grant-self.controller";
import { AgentGrantService } from "./grant.service";

const service = new AgentGrantService();
const adminController = new AgentGrantController(service);
const selfController = new AgentGrantSelfController(service);

/**
 * Administrator routes, mounted at `/admin/oauth` behind `authenticate`,
 * `requireAdmin`, and `requireCompanyScope`.
 */
export const adminGrantRouter = Router();

adminGrantRouter.get("/grants", adminController.listGrants);
adminGrantRouter.patch("/grants/:uid", adminController.updateGrant);
adminGrantRouter.delete("/grants/:uid", adminController.removeGrant);
adminGrantRouter.get("/clients", adminController.listClients);
adminGrantRouter.post("/clients", adminController.createClient);
adminGrantRouter.patch("/clients/:uid", adminController.updateClient);
adminGrantRouter.delete("/clients/:uid", adminController.removeClient);

/**
 * Self-service routes, mounted at `/agent/grants`. The login chain lives here so
 * the mount point stays symmetric with the other `/agent` routes.
 */
export const selfGrantRouter = Router();

selfGrantRouter.use(authenticate);
selfGrantRouter.get("/", selfController.list);
selfGrantRouter.delete("/:uid", selfController.remove);
