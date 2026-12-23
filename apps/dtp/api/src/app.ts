import express, { Application, Request, Response, NextFunction } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { ZodError } from "zod";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { attachLayoutSessionGateway } from "@publix/layout-session";
import { bigintJsonMiddleware } from "@/middlewares/bigint-json.middleware";
import { allowIP } from "@/middlewares/ip-filter.middleware";
import { requestIdMiddleware } from "@/modules/log/request-id.middleware";
import authRouter from "@/modules/auth/auth.route";
import systemRouter from "@/modules/system/system.route";
import adminRouter from "@/modules/admin/admin.route";
import userRouter from "@/modules/user/user.route";
import resourceRouter from "@/modules/resource/resource.route";
import titleRouter from "@/modules/title/title.route";
import editionRouter from "@/modules/edition/edition.route";
import documentRouter from "@/modules/document/document.route";
import documentTemplateRouter from "@/modules/document-template/document-template.route";
import bookCompositionRouter from "@/modules/book-composition/book-composition.route";
import bookRouter from "@/modules/book/book.route";
import workspaceRouter from "@/modules/workspace/workspace.route";
import assetRouter from "@/modules/asset/asset.route";
import articleRouter, { articlePlacementRouter } from "@/modules/article/article.route";
import outputJobRouter from "@/modules/output-job/output-job.route";
import mcpRouter from "@/modules/mcp/mcp.route";
import selfGrantRouter from "@/modules/oauth/grant.route";
import { dtpOAuthCore } from "@/modules/oauth/oauth.wiring";
import { dtpLayoutSessionPorts } from "@/modules/document/layout-session-ports";

const logger = createLogger("app");

export const createApp = (): Application => {
  const app: Application = express();
  app.use(cors({ credentials: true, origin: true }));
  app.use(bigintJsonMiddleware());
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());
  app.use(requestIdMiddleware);

  const ADMIN_ALLOWED_IPS = (process.env.ADMIN_ALLOWED_IPS ?? "127.0.0.1,::1")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const TRUST_PROXY_RAW = process.env.TRUST_PROXY;
  if (TRUST_PROXY_RAW) {
    const TRUST_PROXY: boolean | string =
      TRUST_PROXY_RAW === "true" ? true : TRUST_PROXY_RAW === "false" ? false : TRUST_PROXY_RAW;
    if (TRUST_PROXY) {
      app.set("trust proxy", TRUST_PROXY);
      logger.log("Trust proxy enabled", { value: TRUST_PROXY });
    }
  }

  app.use("/auth", authRouter);
  app.use("/system", allowIP(ADMIN_ALLOWED_IPS), systemRouter);
  app.use("/users", userRouter);
  app.use("/admin", adminRouter);
  app.use("/resources", resourceRouter);
  app.use("/titles", titleRouter);
  app.use("/editions", editionRouter);
  app.use("/document-templates", documentTemplateRouter);
  app.use("/book-compositions", bookCompositionRouter);
  app.use("/documents", documentRouter);
  app.use("/books", bookRouter);
  app.use("/workspace", workspaceRouter);
  app.use("/assets", assetRouter);
  app.use("/articles", articleRouter);
  app.use("/article-placements", articlePlacementRouter);
  app.use("/output-jobs", outputJobRouter);
  app.use("/agent/grants", selfGrantRouter);

  app.use("/authorize/confirm", dtpOAuthCore.oauthPreAuthRateLimit, dtpOAuthCore.confirmRouter);
  app.use("/register", dtpOAuthCore.dcrRateLimit);
  app.use("/token", dtpOAuthCore.oauthPreAuthRateLimit);
  app.use("/revoke", dtpOAuthCore.oauthPreAuthRateLimit);
  app.use(dtpOAuthCore.createAuthorizationServerRouter());
  app.use("/mcp/layout", mcpRouter);

  app.get("/ping", (_req: Request, res: Response) => {
    res.status(200).send("pong");
  });

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ ok: false, message: "Not found", code: ErrorCode.ROUTE_NOT_FOUND });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(422).json({
        ok: false,
        message: "Validation error",
        code: ErrorCode.VALIDATION_ERROR,
        errors: err.flatten().fieldErrors,
      });
      return;
    }

    if (err instanceof HttpError) {
      if (err.status >= 500) {
        logger.error("Unhandled HTTP error", { stack: err.stack, code: err.code });
      }
      res.status(err.status).json({
        ok: false,
        message: err.message,
        ...(err.code ? { code: err.code } : {}),
      });
      return;
    }

    const fallback = err instanceof Error ? err : new Error("Internal server error");
    logger.error("Unhandled error", { stack: fallback.stack });

    res.status(500).json({
      ok: false,
      message: "Internal server error",
    });
  });

  return app;
};

const app = createApp();

if (process.env.NODE_ENV !== "test") {
  dtpOAuthCore.assertConfig();
  const PORT: number = Number(process.env.PORT) || 3100;
  dtpOAuthCore.startSweep();
  const server = app.listen(PORT, () => logger.log(`DTP API ready → http://localhost:${String(PORT)}`));
  attachLayoutSessionGateway(server, dtpLayoutSessionPorts);
}

export default app;
