import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { DeptService } from "@/modules/admin/dept/dept.service";
import { UserService } from "@/modules/admin/user/user.service";
import { MediaService } from "@/modules/admin/media/media.service";
import { AdInfoService } from "@/modules/admin/ad-info/ad-info.service";
import { AdRegionService } from "@/modules/admin/ad-region/ad-region.service";
import { RegionService } from "@/modules/admin/region/region.service";
import { PageService } from "@/modules/admin/page/page.service";
import { EditionService } from "@/modules/admin/edition/edition.service";
import { SectionService } from "@/modules/admin/section/section.service";
import { PageStructService } from "@/modules/admin/page-struct/page-struct.service";
import { TextStylePresetService } from "@/modules/admin/text-style-preset/text-style-preset.service";
import { HolidayService } from "@/modules/admin/holiday/holiday.service";
import { FontInfoService } from "@/modules/admin/font-info/font-info.service";
import { ColorInfoService } from "@/modules/admin/color-info/color-info.service";
import { UnitInfoService } from "@/modules/admin/unit-info/unit-info.service";
import { PageHeaderService } from "@/modules/planner/page-header/page-header.service";
import { PageTemplateService } from "@/modules/planner/page-template/page-template.service";
import { PrinterDriverService } from "@/modules/system/printer-driver/printer-driver.service";
import { PrinterInfoService } from "@/modules/admin/printer-info/printer-info.service";
import {
  CodeDeptController,
  CodeUserController,
  CodeMediaController,
  CodeAdInfoController,
  CodeAdRegionController,
  CodeRegionController,
  CodePageController,
  CodeEditionController,
  CodeSectionController,
  CodePageStructController,
  CodeTextStylePresetController,
  CodeHolidayController,
  CodeFontInfoController,
  CodeColorInfoController,
  CodePageHeaderController,
  CodePageTemplateController,
  CodePrinterDriverController,
  CodePrinterInfoController,
  CodeUnitInfoController,
} from "./code.controller";

// Services (shared with admin module)
const deptService = new DeptService();
const userService = new UserService();
const mediaService = new MediaService();
const adInfoService = new AdInfoService();
const adRegionService = new AdRegionService();
const regionService = new RegionService();
const pageService = new PageService();
const editionService = new EditionService();
const sectionService = new SectionService();
const pageStructService = new PageStructService();
const textStylePresetService = new TextStylePresetService();
const holidayService = new HolidayService();
const fontInfoService = new FontInfoService();
const colorInfoService = new ColorInfoService();
const pageHeaderService = new PageHeaderService();
const pageTemplateService = new PageTemplateService();
const printerDriverService = new PrinterDriverService();
const printerInfoService = new PrinterInfoService();
const unitInfoService = new UnitInfoService();

// Controllers (read-only)
const deptController = new CodeDeptController(deptService);
const userController = new CodeUserController(userService);
const mediaController = new CodeMediaController(mediaService);
const adInfoController = new CodeAdInfoController(adInfoService);
const adRegionController = new CodeAdRegionController(adRegionService);
const regionController = new CodeRegionController(regionService);
const pageController = new CodePageController(pageService);
const editionController = new CodeEditionController(editionService);
const sectionController = new CodeSectionController(sectionService);
const pageStructController = new CodePageStructController(pageStructService);
const textStylePresetController = new CodeTextStylePresetController(textStylePresetService);
const holidayController = new CodeHolidayController(holidayService);
const fontInfoController = new CodeFontInfoController(fontInfoService);
const colorInfoController = new CodeColorInfoController(colorInfoService);
const pageHeaderController = new CodePageHeaderController(pageHeaderService);
const pageTemplateController = new CodePageTemplateController(pageTemplateService);
const printerDriverController = new CodePrinterDriverController(printerDriverService);
const printerInfoController = new CodePrinterInfoController(printerInfoService);
const unitInfoController = new CodeUnitInfoController(unitInfoService);

// Sub-routers (GET only)
const deptRouter = Router({ mergeParams: true });
deptRouter.get("/", deptController.getAll);
deptRouter.get("/:uid", deptController.getByUid);

const userRouter = Router({ mergeParams: true });
userRouter.get("/", userController.getAll);
userRouter.get("/:uid", userController.getByUid);

const mediaRouter = Router({ mergeParams: true });
mediaRouter.get("/", mediaController.getAll);
mediaRouter.get("/:uid", mediaController.getByUid);

const adInfoRouter = Router({ mergeParams: true });
adInfoRouter.get("/", adInfoController.getAll);
adInfoRouter.get("/:uid", adInfoController.getByUid);

const adRegionRouter = Router({ mergeParams: true });
adRegionRouter.get("/", adRegionController.getAll);
adRegionRouter.get("/:uid", adRegionController.getByUid);

const regionRouter = Router({ mergeParams: true });
regionRouter.get("/", regionController.getAll);
regionRouter.get("/:uid", regionController.getByUid);

const pageRouter = Router({ mergeParams: true });
pageRouter.get("/", pageController.getAll);
pageRouter.get("/:uid", pageController.getByUid);

const editionRouter = Router({ mergeParams: true });
editionRouter.get("/", editionController.getAll);
editionRouter.get("/:uid", editionController.getByUid);

const sectionRouter = Router({ mergeParams: true });
sectionRouter.get("/", sectionController.getAll);
sectionRouter.get("/:uid", sectionController.getByUid);

const pageStructRouter = Router({ mergeParams: true });
pageStructRouter.get("/", pageStructController.getAll);
pageStructRouter.get("/:uid", pageStructController.getByUid);

const textStylePresetRouter = Router({ mergeParams: true });
textStylePresetRouter.get("/", textStylePresetController.getAll);
textStylePresetRouter.get("/:uid", textStylePresetController.getByUid);

const holidayRouter = Router({ mergeParams: true });
holidayRouter.get("/", holidayController.getAll);
holidayRouter.get("/:uid", holidayController.getByUid);

const fontInfoRouter = Router({ mergeParams: true });
fontInfoRouter.get("/", fontInfoController.getAll);
fontInfoRouter.get("/meta", fontInfoController.getMeta);
fontInfoRouter.get("/:uid", fontInfoController.getByUid);

const colorInfoRouter = Router({ mergeParams: true });
colorInfoRouter.get("/", colorInfoController.getAll);
colorInfoRouter.get("/meta", colorInfoController.getMeta);
colorInfoRouter.get("/:uid", colorInfoController.getByUid);

const pageHeaderRouter = Router({ mergeParams: true });
pageHeaderRouter.get("/", pageHeaderController.getAll);

const pageTemplateRouter = Router({ mergeParams: true });
pageTemplateRouter.get("/", pageTemplateController.getAll);

const printerDriverRouter = Router({ mergeParams: true });
printerDriverRouter.get("/", printerDriverController.getAll);
printerDriverRouter.get("/:driver", printerDriverController.getByUid);

const printerInfoRouter = Router({ mergeParams: true });
printerInfoRouter.get("/", printerInfoController.getAll);

const unitInfoRouter = Router({ mergeParams: true });
unitInfoRouter.get("/", unitInfoController.get);

// Main router — authenticate + requireCompanyScope (no requireAdmin)
const router = Router();
router.use(authenticate);
router.use(requireCompanyScope);

router.use("/dept", deptRouter);
router.use("/user", userRouter);
router.use("/media", mediaRouter);
router.use("/ad-info", adInfoRouter);
router.use("/ad-region", adRegionRouter);
router.use("/region", regionRouter);
router.use("/page", pageRouter);
router.use("/edition", editionRouter);
router.use("/section", sectionRouter);
router.use("/page-struct", pageStructRouter);
router.use("/text-style-preset", textStylePresetRouter);
router.use("/holiday", holidayRouter);
router.use("/font-info", fontInfoRouter);
router.use("/color-info", colorInfoRouter);
router.use("/page-header", pageHeaderRouter);
router.use("/page-template", pageTemplateRouter);
router.use("/printer-driver", printerDriverRouter);
router.use("/printer-info", printerInfoRouter);
router.use("/unit-info", unitInfoRouter);

export default router;