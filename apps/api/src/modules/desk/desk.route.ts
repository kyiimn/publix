import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import articleRouter from "./article/article.route";
import imageRouter from "./image/image.route";
import adRouter from "./ad/ad.route";

const router = Router();
router.use(authenticate);
router.use(requireCompanyScope);

router.use("/article", articleRouter);
router.use("/image", imageRouter);
router.use("/ad", adRouter);

export default router;