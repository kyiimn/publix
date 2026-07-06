import { Router } from "express";
import companyRouter from "./company/company.route";

const router = Router();

router.use("/company", companyRouter);

export default router;