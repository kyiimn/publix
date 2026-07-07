import { Router } from "express";
import { RegionService } from "./region.service";
import { RegionController } from "./region.controller";

const service = new RegionService();
const controller = new RegionController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;