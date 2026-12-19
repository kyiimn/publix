import { Router } from "express";
import { SystemCompanyService } from "./company.service";
import { SystemCompanyController } from "./company.controller";

const controller = new SystemCompanyController(new SystemCompanyService());
const router = Router();

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;
