import { Request, Response, NextFunction } from "express";
import { PrinterDriverService } from "./printer-driver.service";
import { printerDriverListQuerySchema, updatePrinterDriverSchema } from "@publix/cts-dto";

/**
 * Format a Prisma PrinterDriver row into an API response.
 * @param row - Prisma row from the printer_driver table
 * @returns Formatted response object with ISO 8601 timestamps
 */
const formatPrinterDriver = (row: {
  driver: string;
  manufacturer: string;
  name: string;
  isUse: boolean;
  createdAt: Date;
  updatedAt: Date;
}) => ({
  driver: row.driver,
  manufacturer: row.manufacturer,
  name: row.name,
  isUse: row.isUse,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export class PrinterDriverController {
  constructor(private readonly _service: PrinterDriverService) {}

  /**
   * GET /system/printer-driver — List printer drivers with pagination.
   * @param req - Express request with list query (manufacturer, search, page, limit, ...)
   * @param res - Express response
   * @param next - Express next middleware
   */
  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = printerDriverListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.getAll(query);
      const formatted = items.map(formatPrinterDriver);
      res.status(200).json({ ok: true, data: { items: formatted, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /system/printer-driver/:driver — Get a single printer driver.
   * @param req - Express request with driver param
   * @param res - Express response
   * @param next - Express next middleware
   */
  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const driver = String(req.params.driver ?? "");
      const row = await this._service.getByUid(driver);
      res.status(200).json({ ok: true, data: formatPrinterDriver(row) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /system/printer-driver/manufacturers — Distinct manufacturer values.
   * @param _req - Express request (unused)
   * @param res - Express response
   * @param next - Express next middleware
   */
  getManufacturers = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const manufacturers = await this._service.getManufacturers();
      res.status(200).json({ ok: true, data: { items: manufacturers } });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /system/printer-driver/sync — Sync printer drivers with CUPS (`lpinfo -m`).
   * @param _req - Express request (unused)
   * @param res - Express response
   * @param next - Express next middleware
   */
  sync = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this._service.syncFromCups();
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /system/printer-driver/:driver — Update a printer driver (isUse).
   * @param req - Express request with driver param and update body
   * @param res - Express response
   * @param next - Express next middleware
   */
  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const driver = String(req.params.driver ?? "");
      const dto = updatePrinterDriverSchema.parse(req.body);
      const row = await this._service.updateIsUse(driver, dto.isUse ?? true);
      res.status(200).json({ ok: true, data: formatPrinterDriver(row) });
    } catch (error) {
      next(error);
    }
  };
}