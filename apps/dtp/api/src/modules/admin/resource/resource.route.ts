import { Router } from "express";
import fontRouter from "./font/font.route";
import colorRouter from "./color/color.route";
import unitRouter from "./unit/unit.route";
import outputPresetRouter from "./output-preset/output-preset.route";

const router = Router();

router.use("/fonts", fontRouter);
router.use("/colors", colorRouter);
router.use("/units", unitRouter);
router.use("/output-presets", outputPresetRouter);

export default router;
