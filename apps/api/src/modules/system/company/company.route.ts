import { Router } from "express";
import { CompanyService } from "./company.service";
import { CompanyController } from "./company.controller";

const service = new CompanyService();
const controller = new CompanyController(service);

const router = Router();

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;