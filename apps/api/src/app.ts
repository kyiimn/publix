import express, { Application, Request, Response, NextFunction } from "express";
import cors from "cors";
import { createLogger } from "@paper-gen/core";
import { allowIP } from "@/middlewares/ip-filter.middleware";
import authRouter from "@/modules/auth/auth.route";
import systemRouter from "@/modules/system/system.route";

const logger = createLogger("app");
const app: Application = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const ADMIN_ALLOWED_IPS = ["::1", "127.0.0.1"];
app.use("/auth", authRouter);
app.use("/system", allowIP(ADMIN_ALLOWED_IPS), systemRouter);

app.get("/ping", (_req: Request, res: Response) => {
  res.status(200).send("pong");
  return;
});

app.use((_req: Request, res: Response) => {
  res.status(404).json({ ok: false, message: "Not found" });
});

// ⚠️ Express error-handling middleware REQUIRES exactly 4 parameters.
// Without the 4th (_next), Express treats this as a regular middleware and errors are not caught.
// If ESLint flags _next as unused, add eslint-disable on the line — NEVER remove the parameter.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const error = err as { status?: number; message?: string; stack?: string };
  logger.error("Unhandled error", { stack: error.stack });
  res.status(error.status ?? 500).json({
    ok: false,
    message: error.message ?? "Internal server error",
  });
});

const PORT: number = Number(process.env.PORT) || 3000;
app.listen(PORT, () => logger.log(`Server ready → http://localhost:${String(PORT)}`));

export default app;