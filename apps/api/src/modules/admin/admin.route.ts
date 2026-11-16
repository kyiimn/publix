import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope, requireAdmin } from "./admin.middleware";
import deptRouter from "./dept/dept.route";
import userRouter from "./user/user.route";
import mediaRouter from "./media/media.route";
import adInfoRouter from "./ad-info/ad-info.route";
import adRegionRouter from "./ad-region/ad-region.route";
import regionRouter from "./region/region.route";
import pageRouter from "./page/page.route";
import editionRouter from "./edition/edition.route";
import sectionRouter from "./section/section.route";
import pageStructRouter from "./page-struct/page-struct.route";
import textStylePresetRouter from "./text-style-preset/text-style-preset.route";
import holidayRouter from "./holiday/holiday.route";
import fontInfoRouter from "./font-info/font-info.route";
import colorInfoRouter from "./color-info/color-info.route";
import outputInfoRouter from "./output-info/output-info.route";
import printerInfoRouter from "./printer-info/printer-info.route";
import unitInfoRouter from "./unit-info/unit-info.route";
import agentCredentialRouter from "@/modules/agent/agent-credential.route";

const router = Router();
router.use(authenticate);
router.use(requireAdmin);

// Company-scoped: companyUid from JWT (req.user.companyUid)
router.use("/dept", requireCompanyScope, deptRouter);
router.use("/user", requireCompanyScope, userRouter);
router.use("/media", requireCompanyScope, mediaRouter);
router.use("/ad-info", requireCompanyScope, adInfoRouter);
router.use("/ad-region", requireCompanyScope, adRegionRouter);
router.use("/region", requireCompanyScope, regionRouter);
router.use("/page", requireCompanyScope, pageRouter);
router.use("/edition", requireCompanyScope, editionRouter);
router.use("/section", requireCompanyScope, sectionRouter);
router.use("/page-struct", requireCompanyScope, pageStructRouter);
router.use("/text-style-preset", requireCompanyScope, textStylePresetRouter);
router.use("/holiday", requireCompanyScope, holidayRouter);
router.use("/font-info", requireCompanyScope, fontInfoRouter);
router.use("/color-info", requireCompanyScope, colorInfoRouter);
router.use("/unit-info", requireCompanyScope, unitInfoRouter);
router.use("/output", requireCompanyScope, outputInfoRouter);
router.use("/printer-info", requireCompanyScope, printerInfoRouter);
router.use("/agent-credential", requireCompanyScope, agentCredentialRouter);

export default router;