import express, { Application, Request, Response, NextFunction } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { ZodError } from "zod";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { allowIP } from "@/middlewares/ip-filter.middleware";
import { decimalJsonMiddleware } from "@/middlewares/decimal-json.middleware";
import { requestIdMiddleware } from "@/modules/log/request-id.middleware";
import authRouter from "@/modules/auth/auth.route";
import systemRouter from "@/modules/system/system.route";
import adminRouter from "@/modules/admin/admin.route";
import plannerRouter from "@/modules/planner/planner.route";
import editorRouter from "@/modules/editor/editor.route";
import adEditorRouter from "@/modules/ad-editor/ad-editor.route";
import printControlRouter from "@/modules/print-control/print-control.route";
import codeRouter from "@/modules/code/code.route";
import deskRouter from "@/modules/desk/desk.route";
import storageRouter from "@/modules/storage/storage.route";
import { attachLayoutSessionGateway } from "@publix/layout-session";
import mcpRouter from "@/modules/mcp/page-layout/mcp.route";
import { ctsLayoutSessionPorts } from "@/modules/editor/page-layout/layout-session-ports";
import { ctsOAuthCore } from "@/modules/oauth/oauth.wiring";
import { selfGrantRouter } from "@/modules/oauth/grant.route";

const logger = createLogger("app");
const app: Application = express();
app.use(cors({
  credentials: true,
  origin: true,
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(decimalJsonMiddleware());
app.use(requestIdMiddleware);

const ADMIN_ALLOWED_IPS = (process.env.ADMIN_ALLOWED_IPS ?? "127.0.0.1,::1")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const TRUST_PROXY_RAW = process.env.TRUST_PROXY;
if (TRUST_PROXY_RAW) {
  // Express trust proxy accepts: boolean, number, IP, CIDR, or comma-separated IPs/CIDRs.
  // env vars are always strings, so "true"/"false" must be converted to actual booleans,
  // otherwise proxy-addr throws "invalid IP address: true".
  const TRUST_PROXY: boolean | string =
    TRUST_PROXY_RAW === "true" ? true :
      TRUST_PROXY_RAW === "false" ? false :
        TRUST_PROXY_RAW;
  if (TRUST_PROXY) {
    app.set("trust proxy", TRUST_PROXY);
    logger.log("Trust proxy enabled", { value: TRUST_PROXY });
  }
}

app.use("/auth", authRouter);
app.use("/system", allowIP(ADMIN_ALLOWED_IPS), systemRouter);
app.use("/admin", adminRouter);
app.use("/planner", plannerRouter);
app.use("/editor", editorRouter);
app.use("/ad-editor", adEditorRouter);
app.use("/print-control", printControlRouter);
app.use("/code", codeRouter);
app.use("/desk", deskRouter);
app.use("/storage", storageRouter);
ctsOAuthCore.assertConfig();

// OAuth 2.1 authorization server (MCP). Order is load-bearing:
// the consent form must run before the SDK router, which owns /authorize and
// /token. The SDK rejects `client_credentials` itself (interactive consent
// only), so no interceptor is needed ahead of it.
app.use("/authorize/confirm", ctsOAuthCore.oauthPreAuthRateLimit, ctsOAuthCore.confirmRouter);
app.use("/register", ctsOAuthCore.dcrRateLimit);
app.use("/token", ctsOAuthCore.oauthPreAuthRateLimit);
app.use("/revoke", ctsOAuthCore.oauthPreAuthRateLimit);
app.use(ctsOAuthCore.createAuthorizationServerRouter());
ctsOAuthCore.startSweep();

app.use("/agent/grants", selfGrantRouter);
app.use("/mcp/layout", mcpRouter);

app.get("/ping", (_req: Request, res: Response) => {
  res.status(200).send("pong");
  return;
});

app.use((_req: Request, res: Response) => {
  res.status(404).json({ ok: false, message: "Not found", code: ErrorCode.ROUTE_NOT_FOUND });
});

// Express error-handling middleware REQUIRES exactly 4 parameters.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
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

  const error = err as { status?: number; message?: string; stack?: string; code?: string };
  logger.error("Unhandled error", { stack: error.stack });

  if (err instanceof HttpError) {
    res.status(err.status).json({
      ok: false,
      message: err.message,
      ...(err.code ? { code: err.code } : {}),
    });
    return;
  }

  res.status(error.status ?? 500).json({
    ok: false,
    message: "Internal server error",
  });
});

const PORT: number = Number(process.env.PORT) || 3000;
const server = app.listen(PORT, () => logger.log(`Server ready → http://localhost:${String(PORT)}`));
attachLayoutSessionGateway(server, ctsLayoutSessionPorts);

export default app;