import { Router } from "express";
import { ArticleService } from "./article.service";
import { ArticleController } from "./article.controller";

const service = new ArticleService();
const controller = new ArticleController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.post("/:uid/lock", controller.lock);
router.post("/:uid/unlock", controller.unlock);
router.delete("/:uid", controller.delete);

export default router;