import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope, validateMediaScope } from "./admin.middleware";
import deptRouter from "./dept/dept.route";
import userRouter from "./user/user.route";
import { mediaListRouter, mediaItemRouter } from "./media/media.route";
import adRouter from "./ad/ad.route";
import adRegionRouter from "./ad-region/ad-region.route";
import regionRouter from "./region/region.route";
import pageRouter from "./page/page.route";
import editionRouter from "./edition/edition.route";
import sectionRouter from "./section/section.route";
import pageStructRouter from "./page-struct/page-struct.route";
import holidayRouter from "./holiday/holiday.route";
import fontInfoRouter from "./font-info/font-info.route";
import colorInfoRouter from "./color-info/color-info.route";

const router = Router();
router.use(authenticate);

// Company-scoped: companyUid from JWT (req.user.companyUid)
router.use("/dept", requireCompanyScope, deptRouter);
router.use("/user", requireCompanyScope, userRouter);
router.use("/media", requireCompanyScope, mediaListRouter);
router.use("/font-info", requireCompanyScope, fontInfoRouter);
router.use("/color-info", requireCompanyScope, colorInfoRouter);

// Media-scoped: mediaUid from route params, validated + scope-checked by middleware
router.use("/media/:mediaUid", validateMediaScope, mediaItemRouter);
router.use("/media/:mediaUid/ad", validateMediaScope, adRouter);
router.use("/media/:mediaUid/ad-region", validateMediaScope, adRegionRouter);
router.use("/media/:mediaUid/region", validateMediaScope, regionRouter);
router.use("/media/:mediaUid/page", validateMediaScope, pageRouter);
router.use("/media/:mediaUid/edition", validateMediaScope, editionRouter);
router.use("/media/:mediaUid/section", validateMediaScope, sectionRouter);
router.use("/media/:mediaUid/page-struct", validateMediaScope, pageStructRouter);
router.use("/media/:mediaUid/holiday", validateMediaScope, holidayRouter);

export default router;