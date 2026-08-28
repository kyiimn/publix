import { Socket, createConnection } from "node:net";
import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { DEFAULT_LIMIT, PRINTER_CONNECTION_TIMEOUT_MS } from "@paper-gen/dto";
import type {
  CreatePrinterInfoRequest,
  UpdatePrinterInfoRequest,
  PrinterInfoListQuery,
  CheckPrinterConnectionRequest,
  CheckPrinterConnectionResponse,
} from "@paper-gen/dto";

const logger = createLogger("PrinterInfoService");

const PRINTER_INFO_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
  printerDriver: { select: { name: true, manufacturer: true } },
} as const;

/**
 * Prisma 조회 결과를 API 응답 형태로 변환한다.
 * `media` 관계를 펼쳐서 `companyUid`, `companyName`, `mediaName`을,
 * `printerDriver` 관계를 펼쳐서 `driverName`을 최상위에 추가한다.
 *
 * @param printerInfo - Prisma 조회 결과 (media, printerDriver 관계 포함)
 * @returns 관계를 평탄화한 응답 객체
 */
const formatPrinterInfo = (
  printerInfo: {
    media: { companyUid: string; name: string; company: { name: string } };
    printerDriver: { name: string; manufacturer: string } | null;
    [k: string]: unknown;
  },
) => {
  const { media, printerDriver, ...rest } = printerInfo;
  return {
    ...rest,
    companyUid: media.companyUid,
    companyName: media.company.name,
    mediaName: media.name,
    ...(printerDriver && { driverName: printerDriver.name, driverManufacturer: printerDriver.manufacturer }),
  };
};

export class PrinterInfoService {
  /**
   * 프린터 정보 목록을 조회한다. media 스코프(companyUid)로 필터링한다.
   *
   * @param companyUid - 호출자 회사 uid (JWT)
   * @param query - 목록 조회 쿼리 (페이지네이션, 정렬, 필터)
   * @returns 목록 응답 (items, total, page, limit)
   */
  getAll = async (companyUid: string, query: PrinterInfoListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, printerDriverUid, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(printerDriverUid !== undefined && { printerDriverUid }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.printerInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: PRINTER_INFO_INCLUDE,
        })
      : await prisma.printerInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: PRINTER_INFO_INCLUDE,
        });

    const total = await prisma.printerInfo.count({ where });

    return { items: items.map(formatPrinterInfo), total, page, limit: effectiveLimit };
  };

  /**
   * uid로 단일 프린터 정보를 조회한다. companyUid 스코프를 검증한다.
   *
   * @param companyUid - 호출자 회사 uid (JWT)
   * @param uid - 프린터 정보 uid
   * @returns 프린터 정보 응답
   * @throws {HttpError} 404 if not found or outside company scope
   */
  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.printerInfo.findUnique({ where: { uid }, include: PRINTER_INFO_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "PrinterInfo not found", "NOT_FOUND");
    }
    return formatPrinterInfo(entity);
  };

  /**
   * 프린터 드라이버 PK(`PrinterDriver.driver`)가 존재하는지 확인한다.
   * PrinterDriver는 companyUid가 없는 시스템 공용 테이블이므로 소유권 검증 없이 존재 여부만 확인한다.
   *
   * @param driver - 프린터 드라이버 PK (VarChar(128))
   * @throws {HttpError} 404 if driver not found
   */
  private assertPrinterDriverExists = async (driver: string): Promise<void> => {
    const row = await prisma.printerDriver.findUnique({ where: { driver }, select: { driver: true } });
    if (!row) {
      throw new HttpError(404, "PrinterDriver not found", "NOT_FOUND");
    }
  };

  /**
   * 프린터 정보를 생성한다. media와 printerDriver 존재 여부를 검증한다.
   *
   * @param companyUid - 호출자 회사 uid (JWT)
   * @param dto - 생성 요청 DTO
   * @returns 생성된 프린터 정보 응답
   * @throws {HttpError} 404 if media not found, 403 if scope mismatch, 404 if driver not found, 409 if duplicate name
   */
  create = async (companyUid: string, dto: CreatePrinterInfoRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    await this.assertPrinterDriverExists(dto.printerDriverUid);
    try {
      const entity = await prisma.printerInfo.create({
        data: {
          mediaUid: dto.mediaUid,
          printerDriverUid: dto.printerDriverUid,
          name: dto.name,
          ip: dto.ip,
          port: dto.port,
          type: dto.type,
          ...(dto.queueName !== undefined && { queueName: dto.queueName }),
          sort: dto.sort,
          isUse: dto.isUse,
        },
        include: PRINTER_INFO_INCLUDE,
      });
      logger.log("PrinterInfo created", { uid: entity.uid });
      return formatPrinterInfo(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", mediaUid: "mediaUid" });
    }
  };

  /**
   * 프린터 정보를 수정한다. mediaUid/printerDriverUid는 FK이므로 변경 불가(DTO에서 제외).
   * name은 unique 키 (mediaUid, name)의 일부지만 매체가 고정이므로 변경을 허용하며,
   * 동일 매체 내 중복 이름은 Prisma P2002 에러를 422(DUPLICATE)로 매핑해 반환한다.
   *
   * @param companyUid - 호출자 회사 uid (JWT)
   * @param uid - 프린터 정보 uid
   * @param dto - 수정 요청 DTO (name, ip, port, type, queueName, sort, isUse)
   * @returns 수정된 프린터 정보 응답
   * @throws {HttpError} 404 if not found or outside company scope, 422 if duplicate name
   */
  update = async (companyUid: string, uid: string, dto: UpdatePrinterInfoRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.ip !== undefined && { ip: dto.ip }),
      ...(dto.port !== undefined && { port: dto.port }),
      ...(dto.type !== undefined && { type: dto.type }),
      ...(dto.queueName !== undefined && { queueName: dto.queueName }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
    };
    try {
      const entity = await prisma.printerInfo.update({
        where: { uid },
        data,
        include: PRINTER_INFO_INCLUDE,
      });
      logger.log("PrinterInfo updated", { uid });
      return formatPrinterInfo(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", mediaUid: "mediaUid" });
    }
  };

  /**
   * 프린터 정보를 삭제한다.
   *
   * @param companyUid - 호출자 회사 uid (JWT)
   * @param uid - 프린터 정보 uid
   * @throws {HttpError} 404 if not found or outside company scope
   */
  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.printerInfo.delete({ where: { uid } });
    logger.log("PrinterInfo deleted", { uid });
  };

  /**
   * 프린터 접속을 확인한다. type/ip/port로 TCP 커넥트를 시도한다.
   * 접속 실패도 정상 결과(reachable=false)로 반환한다 — 실패 사유가 테스트의 정상 출력이기 때문이다.
   *
   * @param dto - 접속확인 요청 (type, ip, port)
   * @returns 접속확인 결과 (reachable, latencyMs, 실패 시 message)
   */
  checkConnection = async (dto: CheckPrinterConnectionRequest): Promise<CheckPrinterConnectionResponse> => {
    const startedAt = Date.now();
    try {
      await new Promise<void>((resolve, reject) => {
        const socket: Socket = createConnection({ host: dto.ip, port: dto.port });
        socket.setTimeout(PRINTER_CONNECTION_TIMEOUT_MS);
        socket.once("connect", () => {
          socket.destroy();
          resolve();
        });
        socket.once("timeout", () => {
          socket.destroy();
          reject(new Error("TIMEOUT"));
        });
        socket.once("error", (err: NodeJS.ErrnoException) => {
          socket.destroy();
          reject(new Error(err.code ?? "ERROR"));
        });
      });
      return { reachable: true, latencyMs: Date.now() - startedAt };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "ERROR";
      const message =
        reason === "TIMEOUT"
          ? `연결 시간이 초과되었습니다 (${PRINTER_CONNECTION_TIMEOUT_MS / 1000}초)`
          : reason === "ECONNREFUSED"
            ? "연결이 거부되었습니다 (포트가 닫혀있음)"
            : reason === "EHOSTUNREACH" || reason === "ENETUNREACH" || reason === "ENOTFOUND"
              ? "호스트에 도달할 수 없습니다"
              : "연결에 실패했습니다";
      logger.debug("Printer connection check failed", { ip: dto.ip, port: dto.port, reason });
      return { reachable: false, message };
    }
  };
}