import { Router } from "express";
import { UnitInfoController } from "./unit-info.controller";
import { UnitInfoService } from "./unit-info.service";

const service = new UnitInfoService();
const controller = new UnitInfoController(service);

/**
 * /admin/unit-info — 업체 단위 조판 단위 설정 (단일 값).
 * 업체당 1행이므로 uid 경로가 없다: GET(조회, 기본값 폴백) + PUT(upsert 저장).
 */
const router = Router({ mergeParams: true });

router.get("/", controller.get);
router.put("/", controller.save);

export default router;