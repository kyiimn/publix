import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { BookService } from "./book.service";
import { BookController } from "./book.controller";

const controller = new BookController(new BookService());
const router = Router();

router.use(authenticate, requireCompanyScope);
router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:uid", controller.getByUid);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);
router.post("/:uid/documents", controller.addDocument);
router.patch("/:uid/documents/reorder", controller.reorder);
router.patch("/:uid/documents/numbering-refreshed", controller.markNumberingRefreshed);
router.patch("/:uid/documents/:docUid", controller.updateDocument);
router.delete("/:uid/documents/:docUid", controller.deleteDocument);
router.post("/:uid/batch-update", controller.batchUpdate);
router.post("/:uid/export-pdf", controller.exportPdf);
router.post("/:uid/package", controller.packageBook);

export default router;
