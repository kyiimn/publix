import type { Server } from "node:http";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import { createLogger } from "@publix/core";
import { MCP_LIMIT_UNLIMITED } from "@publix/cts-dto";
import {
  ClientMessageSchema,
  type HelloMessage,
  type ResMessage,
} from "@publix/dto";
import { prisma } from "@publix/cts-db";
import { LogAction, LogModule } from "@publix/cts-db";
import { getCompanyLimits } from "@/lib/scope-assertions";
import { logService } from "@/modules/log/log.service";
import { AuthService } from "@/modules/auth/auth.service";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { layoutSessionHub, type LayoutSession } from "./layout-session.gateway";
import { resolveHelloRejection } from "./layout-session-access";

const logger = createLogger("LayoutSessionGateway");

const LAYOUT_SESSION_PATH = "/ws/layout";
const HEARTBEAT_MS = 30_000;
const IDLE_TIMEOUT_MS = 10 * 60_000;
const ACCESS_COOKIE = "access_token";
const CLOSE_UNAUTHORIZED = 4001;

const authService = new AuthService();

const readCookie = (header: string | undefined, name: string): string | null => {
  if (header === undefined) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
};

const isCompanyLayout = async (
  layoutUid: string,
  companyUid: string,
): Promise<boolean> => {
  const layout = await prisma.pageLayout.findUnique({
    where: { uid: layoutUid },
    select: {
      plan: {
        select: { publish: { select: { media: { select: { companyUid: true } } } } },
      },
    },
  });
  return layout?.plan.publish.media.companyUid === companyUid;
};

const sendFrame = (socket: WebSocket, frame: unknown): void => {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame));
};

const revoke = (socket: WebSocket, reason: string, code: number): void => {
  sendFrame(socket, { t: "revoke", reason });
  socket.close(code, reason);
};

/**
 * Handles one authenticated layout session socket: hello registration, frame
 * routing, heartbeat liveness, and idle expiry.
 *
 * @param socket - Upgraded WebSocket connection.
 * @param user - Authenticated human editor derived from the cookie JWT.
 * @returns Nothing; lifecycle is event-driven.
 *
 * @example
 * ```typescript
 * // inside the upgrade handler, after cookie authentication:
 * handleLiveConnection(ws, user);
 * ```
 */
const handleLiveConnection = (socket: WebSocket, user: AuthUserEntity): void => {
  let layoutUid: string | null = null;
  let alive = true;

  const heartbeat = setInterval(() => {
    const session = layoutUid !== null ? layoutSessionHub.get(layoutUid) : null;
    if (session !== null && Date.now() - session.lastSeenAt > IDLE_TIMEOUT_MS) {
      logger.warn("Layout session idle timeout", { layoutUid });
      revoke(socket, "idle-timeout", CLOSE_UNAUTHORIZED);
      return;
    }
    if (!alive) {
      socket.terminate();
      return;
    }
    alive = false;
    socket.ping();
  }, HEARTBEAT_MS);

  socket.on("pong", (): void => {
    alive = true;
    if (layoutUid !== null) layoutSessionHub.touch(layoutUid);
  });

  socket.on("close", (): void => {
    clearInterval(heartbeat);
    if (layoutUid !== null) {
      const session = layoutSessionHub.get(layoutUid);
      if (session !== null && session.socket === socket) {
        for (const agent of session.pairedAgents.values()) {
          void logService.log(
            { companyUid: session.companyUid, userUid: session.userUid },
            {
              action: LogAction.AI_SESSION_DETACH,
              module: LogModule.AGENT,
              entityType: "PageLayout",
              entityUid: layoutUid,
              metadata: {
                agentKey: agent.agentKey,
                reason: "ws-close",
              },
            },
          );
        }
      }
      layoutSessionHub.unregisterIfSocket(layoutUid, socket);
    }
  });

  socket.on("error", (): void => {
    socket.terminate();
  });

  const register = async (hello: HelloMessage): Promise<void> => {
    const owned = await isCompanyLayout(hello.layoutUid, user.companyUid);
    const mcpLimit = owned ? (await getCompanyLimits(user.companyUid)).mcpLimit : MCP_LIMIT_UNLIMITED;
    const rejection = resolveHelloRejection(owned, mcpLimit);
    if (rejection !== null) {
      logger.warn(
        rejection.reason === "MCP_DISABLED"
          ? "Layout session rejected: MCP disabled for company"
          : "Layout session scope mismatch",
        {
          layoutUid: hello.layoutUid,
          companyUid: user.companyUid,
          ...(rejection.reason === "MCP_DISABLED" && { userUid: user.uid }),
        },
      );
      revoke(socket, rejection.reason, rejection.code);
      return;
    }
    layoutUid = hello.layoutUid;
    const session: LayoutSession = {
      layoutUid: hello.layoutUid,
      userUid: user.uid,
      userName: user.name,
      companyUid: user.companyUid,
      revision: hello.revision,
      summary: hello.summary as LayoutSession["summary"],
      mode: "",
      selection: [],
      focusedTextFrame: null,
      activePage: null,
      socket,
      connectedAt: Date.now(),
      lastSeenAt: Date.now(),
      pairedAgents: new Map(),
    };
    layoutSessionHub.register(session);
    logger.log("Layout session attached", { layoutUid: hello.layoutUid, userUid: user.uid });
  };

  socket.on("message", (raw: RawData): void => {
    alive = true;
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw.toString());
    } catch {
      logger.debug("Malformed layout session frame");
      return;
    }
    const parsed = ClientMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      logger.debug("Invalid layout session frame", parsed.error.flatten());
      return;
    }
    const frame = parsed.data;
    switch (frame.t) {
      case "hello":
        void register(frame);
        break;
      case "state":
        if (layoutUid !== null) layoutSessionHub.acceptState(layoutUid, frame);
        break;
      case "res":
        if (layoutUid !== null) layoutSessionHub.acceptResponse(layoutUid, frame as ResMessage);
        break;
      case "ping":
        sendFrame(socket, { t: "pong" });
        break;
      default:
        break;
    }
  });
};

const handleUpgrade = (
  wss: WebSocketServer,
  req: import("node:http").IncomingMessage,
  socket: import("node:stream").Duplex,
  head: Buffer,
): void => {
  const path = (req.url ?? "").split("?")[0];
  if (path !== LAYOUT_SESSION_PATH) {
    socket.destroy();
    return;
  }
  const token = readCookie(req.headers.cookie, ACCESS_COOKIE);
  if (token === null) {
    socket.destroy();
    return;
  }
  void authService
    .verifyAccessToken(token)
    .then((user) => {
      wss.handleUpgrade(req, socket, head, (ws) => {
        handleLiveConnection(ws, user);
      });
    })
    .catch(() => {
      socket.destroy();
    });
};

/**
 * Attaches the layout session WebSocket gateway to the Express HTTP server.
 *
 * Only the `/ws/layout` path is upgraded; every other upgrade request is
 * destroyed. Authentication reuses the HttpOnly `access_token` cookie JWT —
 * agents never connect here directly (they go through MCP, D-9).
 *
 * @param server - HTTP server returned by `app.listen(...)`.
 * @returns Nothing; the gateway lives for the server's lifetime.
 *
 * @example
 * ```typescript
 * const server = app.listen(PORT, onReady);
 * attachLayoutSessionGateway(server);
 * ```
 */
export const attachLayoutSessionGateway = (server: Server): void => {
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    handleUpgrade(wss, req, socket, head);
  });
  logger.log("Layout session gateway attached", { path: LAYOUT_SESSION_PATH });
};
