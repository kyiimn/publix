import { exec } from "node:child_process";
import { promisify } from "node:util";
import { prisma } from "@paper-gen/db";
import { createLogger, ErrorCode } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { DEFAULT_LIMIT, updatePrinterDriverSchema } from "@paper-gen/dto";
import type { PrinterDriverListQuery, SyncPrinterDriverResponse } from "@paper-gen/dto";

const execAsync = promisify(exec);
const logger = createLogger("PrinterDriverService");

/** `lpinfo -m`으로 조회되는 CUPS 드라이버 행 (`<드라이버ID> <이름>` 형식). */
type CupsDriverRow = {
  /** CUPS 드라이버 ID (예: `drv:///sample.drv/generic.ppd`, `foomatic:xxx.ppd`). */
  driverId: string;
  /** CUPS가 표시하는 드라이버 이름 (예: `Generic IPP Everywhere Printer`). */
  name: string;
};

/** `lpinfo -m` 출력에 나타나는 IPP Everywhere 드라이버의 CUPS 행 이름 부분. */
const IPP_EVERYWHERE_LABEL = "everywhere";

const parseLpinfoOutput = (stdout: string): CupsDriverRow[] => {
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const separatorIndex = line.indexOf(" ");
      if (separatorIndex === -1) {
        return { driverId: line, name: line };
      }
      return { driverId: line.slice(0, separatorIndex), name: line.slice(separatorIndex + 1) };
    });
};

export class PrinterDriverService {
  getAll = async (query: PrinterDriverListQuery) => {
    const { page, limit, sortBy, sortOrder, search, manufacturer, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(manufacturer !== undefined && { manufacturer }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.printerDriver.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
        })
      : await prisma.printerDriver.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
        });

    const total = await prisma.printerDriver.count({ where });

    return { items, total, page, limit: effectiveLimit };
  };

  getByUid = async (driver: string) => {
    const row = await prisma.printerDriver.findUnique({ where: { driver } });
    if (!row) {
      throw new HttpError(404, "PrinterDriver not found", "NOT_FOUND");
    }
    return row;
  };

  getManufacturers = async (): Promise<string[]> => {
    const rows = await prisma.printerDriver.findMany({
      select: { manufacturer: true },
      distinct: ["manufacturer"],
      orderBy: { manufacturer: "asc" },
    });
    return rows.map((row) => row.manufacturer);
  };

  updateIsUse = async (driver: string, isUse: boolean) => {
    await this.getByUid(driver);
    return prisma.printerDriver.update({
      where: { driver },
      data: { isUse },
    });
  };

  /**
   * CUPS가 지원하는 드라이버 목록(`lpinfo -m`)과 PrinterDriver 테이블을 동기화한다.
   *
   * - CUPS에 있는 드라이버는 upsert한다.
   * - CUPS에서 사라진 드라이버는 다른 테이블에서 참조 중이지 않은 경우에만 삭제하고,
   *   참조 중이면 삭제하지 않고(작업 전체를 중단하지 않음) 결과의 `blocked`로 보고한다.
   * - "IPP Everywhere" 항목은 CUPS 목록에 없어도 항상 별도로 추가한다.
   *
   * 전체 작업은 단일 트랜잭션으로 실행된다.
   *
   * @returns 동기화 결과 (synced/disabled/blocked/total)
   * @throws {HttpError} `lpinfo -m` 실행 실패 시 500 (CUPS_SYNC_FAILED)
   */
  syncFromCups = async (): Promise<SyncPrinterDriverResponse> => {
    const cupsRows = await this.fetchCupsDrivers();

    // IPP Everywhere는 CUPS 목록에 없어도 항상 포함한다.
    const hasEverywhere = cupsRows.some(
      (row) => row.name.toLowerCase().includes(IPP_EVERYWHERE_LABEL) || row.driverId.toLowerCase().includes(IPP_EVERYWHERE_LABEL),
    );
    const cupsDrivers: CupsDriverRow[] = hasEverywhere
      ? cupsRows
      : [...cupsRows, { driverId: "everywhere", name: "IPP Everywhere Printer" }];

    const cupsDriverIds = new Set(cupsDrivers.map((row) => row.driverId));

    // 참조 무결성 검사: 다른 테이블에서 참조하는 driver는 삭제 대상에서 제외
    const existingDrivers = await prisma.printerDriver.findMany({ select: { driver: true } });
    const existingIds = new Set(existingDrivers.map((row) => row.driver));
    const removedIds = [...existingIds].filter((driver) => !cupsDriverIds.has(driver));

    const referencedIds = await this.findReferencedDrivers(removedIds);
    const deletableIds = removedIds.filter((id) => !referencedIds_has(referencedIds, id));

    const result = await prisma.$transaction(async (tx) => {
      for (const row of cupsDrivers) {
        const manufacturer = extractManufacturer(row.name);
        await tx.printerDriver.upsert({
          where: { driver: row.driverId },
          create: {
            driver: row.driverId,
            manufacturer,
            name: row.name,
            isUse: true,
          },
          update: {
            manufacturer,
            name: row.name,
            isUse: true,
          },
        });
      }

      for (const driver of deletableIds) {
        await tx.printerDriver.delete({ where: { driver } });
      }

      const total = await tx.printerDriver.count();
      return { synced: cupsDrivers.length, disabled: 0, blocked: referencedIds_toArray(referencedIds), total };
    });

    logger.log("PrinterDriver synced from CUPS", {
      synced: result.synced,
      deleted: deletableIds.length,
      blocked: result.blocked.length,
    });

    return result;
  };

  /**
   * `lpinfo -m`을 실행해 CUPS 드라이버 목록을 조회한다.
   *
   * @returns 파싱된 CUPS 드라이버 행 목록
   * @throws {HttpError} 명령 실행 실패 시 500 (CUPS_SYNC_FAILED)
   */
  private fetchCupsDrivers = async (): Promise<CupsDriverRow[]> => {
    try {
      const { stdout } = await execAsync("lpinfo -m");
      return parseLpinfoOutput(stdout);
    } catch (error) {
      logger.error("lpinfo -m failed", error);
      throw new HttpError(500, "CUPS 드라이버 목록을 조회할 수 없습니다.", ErrorCode.CUPS_SYNC_FAILED);
    }
  };

  /**
   * 삭제 예정 드라이버 중 다른 테이블에서 참조 중인 항목을 찾는다.
   * PrinterInfo.printerDriverUid FK가 PrinterDriver.driver를 참조하므로
   * 프린터 정보에서 참조 중인 driver를 조회한다.
   *
   * @param driverIds - 삭제 검사 대상 driver PK 목록
   * @returns 참조 중인 driver PK 집합
   */
  private findReferencedDrivers = async (driverIds: string[]): Promise<Set<string>> => {
    if (driverIds.length === 0) return new Set();
    const rows = await prisma.printerInfo.findMany({
      where: { printerDriverUid: { in: driverIds } },
      select: { printerDriverUid: true },
      distinct: ["printerDriverUid"],
    });
    return new Set(rows.map((row) => row.printerDriverUid));
  };
}

const referencedIds_has = (set: Set<string>, id: string): boolean => set.has(id);
const referencedIds_toArray = (set: Set<string>): string[] => [...set];

/**
 * CUPS 드라이버 이름에서 제조사를 추정한다.
 * `lpinfo -m` 이름 형식은 `제조사 모델명 ...`이며, 첫 토큰을 제조사로 사용한다.
 * 토큰이 없거나 비어 있으면 "Unknown"을 반환한다.
 *
 * @param name - CUPS가 표시하는 드라이버 이름 (예: `Alps MD-1000 Foomatic/md2k`)
 * @returns 추정된 제조사 (예: `Alps`)
 */
const extractManufacturer = (name: string): string => {
  const firstToken = name.trim().split(/\s+/)[0] ?? "";
  return firstToken.length > 0 ? firstToken : "Unknown";
};