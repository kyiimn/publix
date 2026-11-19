import { Request, Response, NextFunction } from "express";
import { DeptService } from "@/modules/admin/dept/dept.service";
import { UserService } from "@/modules/admin/user/user.service";
import { UnitInfoService } from "@/modules/admin/unit-info/unit-info.service";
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
import { PageHeaderService } from "@/modules/planner/page-header/page-header.service";
import { PageTemplateService } from "@/modules/planner/page-template/page-template.service";
import { PrinterDriverService } from "@/modules/system/printer-driver/printer-driver.service";
import { PrinterInfoService } from "@/modules/admin/printer-info/printer-info.service";
import { requireUser } from "@/lib/request-guards";
import {
  uidParamSchema,
  deptListQuerySchema,
  userListQuerySchema,
  mediaListQuerySchema,
  adInfoListQuerySchema,
  adRegionListQuerySchema,
  regionListQuerySchema,
  pageListQuerySchema,
  editionListQuerySchema,
  sectionListQuerySchema,
  pageStructListQuerySchema,
  textStylePresetListQuerySchema,
  holidayListQuerySchema,
  fontInfoListQuerySchema,
  colorInfoListQuerySchema,
  pageHeaderListQuerySchema,
  pageTemplateListQuerySchema,
  printerDriverListQuerySchema,
  printerInfoListQuerySchema,
} from "@publix/cts-dto";

/* ------------------------------------------------------------------ */
/*  Dept                                                              */
/* ------------------------------------------------------------------ */
export class CodeDeptController {
  constructor(private readonly _service: DeptService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = deptListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dept = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: dept });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  User                                                              */
/* ------------------------------------------------------------------ */
export class CodeUserController {
  constructor(private readonly _service: UserService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = userListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const user = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: user });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  Media                                                             */
/* ------------------------------------------------------------------ */
export class CodeMediaController {
  constructor(private readonly _service: MediaService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = mediaListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const media = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: media });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  Ad                                                                */
/* ------------------------------------------------------------------ */
export class CodeAdInfoController {
  constructor(private readonly _service: AdInfoService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = adInfoListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const adInfo = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: adInfo });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  AdRegion                                                          */
/* ------------------------------------------------------------------ */
export class CodeAdRegionController {
  constructor(private readonly _service: AdRegionService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = adRegionListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const adRegion = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: adRegion });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  Region                                                            */
/* ------------------------------------------------------------------ */
export class CodeRegionController {
  constructor(private readonly _service: RegionService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = regionListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const region = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: region });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  Page                                                              */
/* ------------------------------------------------------------------ */
export class CodePageController {
  constructor(private readonly _service: PageService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = pageListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const page = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: page });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  Edition                                                           */
/* ------------------------------------------------------------------ */
export class CodeEditionController {
  constructor(private readonly _service: EditionService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = editionListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const edition = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: edition });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  Section                                                           */
/* ------------------------------------------------------------------ */
export class CodeSectionController {
  constructor(private readonly _service: SectionService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = sectionListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const section = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: section });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  PageStruct                                                        */
/* ------------------------------------------------------------------ */
export class CodePageStructController {
  constructor(private readonly _service: PageStructService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = pageStructListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const pageStruct = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: pageStruct });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  TextStylePreset                                                   */
/* ------------------------------------------------------------------ */
export class CodeTextStylePresetController {
  constructor(private readonly _service: TextStylePresetService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = textStylePresetListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const textStylePreset = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: textStylePreset });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  Holiday                                                           */
/* ------------------------------------------------------------------ */
export class CodeHolidayController {
  constructor(private readonly _service: HolidayService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = holidayListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, filter);
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const holiday = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: holiday });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  FontInfo                                                          */
/* ------------------------------------------------------------------ */
export class CodeFontInfoController {
  constructor(private readonly _service: FontInfoService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = fontInfoListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const fontInfo = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: fontInfo });
    } catch (error) {
      next(error);
    }
  };

  getMeta = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const meta = await this._service.getMeta(companyUid);
      res.status(200).json({ ok: true, data: meta });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  ColorInfo                                                         */
/* ------------------------------------------------------------------ */
export class CodeColorInfoController {
  constructor(private readonly _service: ColorInfoService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = colorInfoListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const colorInfo = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: colorInfo });
    } catch (error) {
      next(error);
    }
  };

  getMeta = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const meta = await this._service.getMeta(companyUid);
      res.status(200).json({ ok: true, data: meta });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  PageHeader (read-only, planner service reused)                    */
/* ------------------------------------------------------------------ */
export class CodePageHeaderController {
  constructor(private readonly _service: PageHeaderService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = pageHeaderListQuerySchema.parse(req.query);
      const result = await this._service.getAll(companyUid, query);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  PageTemplate (read-only, planner service reused)                  */
/* ------------------------------------------------------------------ */
export class CodePageTemplateController {
  constructor(private readonly _service: PageTemplateService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = pageTemplateListQuerySchema.parse(req.query);
      const result = await this._service.getAll(companyUid, query);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  PrinterDriver (read-only, system service reused)                  */
/* ------------------------------------------------------------------ */
export class CodePrinterDriverController {
  constructor(private readonly _service: PrinterDriverService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      requireUser(req);
      const query = printerDriverListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll({ ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      requireUser(req);
      const driver = String(req.params.driver ?? "");
      const row = await this._service.getByUid(driver);
      res.status(200).json({ ok: true, data: row });
    } catch (error) {
      next(error);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  PrinterInfo (read-only, admin service reused)                     */
/* ------------------------------------------------------------------ */
export class CodePrinterInfoController {
  constructor(private readonly _service: PrinterInfoService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = printerInfoListQuerySchema.parse(req.query);
      const { page, limit, ...filter } = query;
      const { items, total } = await this._service.getAll(companyUid, { ...filter, isUse: true });
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };
}
/* ------------------------------------------------------------------ */
/*  UnitInfo (read-only, admin service reused)                        */
/* ------------------------------------------------------------------ */
export class CodeUnitInfoController {
  constructor(private readonly _service: UnitInfoService) {}

  /**
   * GET /code/unit-info — Get the authenticated company's unit setting.
   * 설정 행이 없으면 404를 반환한다 — 클라이언트는 404를 기본값(mm/%/%)으로 해석한다.
   * @param req - Express request (companyUid from JWT)
   * @param res - Express response
   * @param next - Express next middleware
   */
  get = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const unitInfo = await this._service.get(companyUid);
      res.status(200).json({ ok: true, data: unitInfo });
    } catch (error) {
      next(error);
    }
  };
}
