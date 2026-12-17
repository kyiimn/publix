import type { Server } from "node:http";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import { createLogger } from "@publix/core";
import {
  ClientMessageSchema,
  MCP_LIMIT_UNLIMITED,
  type HelloMessage,
  type ResMessage,
} from "@publix/dto";
import { layoutSessionHub, type LayoutSession, type LayoutSessionHub } from "./layout-session.gateway.js";
import { resolveHelloRejection } from "./layout-session-access.js";
import type { LayoutSessionGatewayPorts, LayoutSessionUser } from "./layout-session.ports.js";

const logger = createLogger("LayoutSessionGateway");

const LAYOUT_SESSION_PATH = "/ws/layout";
const HEARTBEAT_MS = 30_000;
const IDLE_TIMEOUT_MS = 10 * 60_000;
const ACCESS_COOKIE = "access_token";
const CLOSE_UNAUTHORIZED = 4001;

const readCookie = (header: string | undefined, name: string): string | null => {
  if (header === undefined) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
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
 * @param ports - Host-supplied auth/scope/limit/audit adapters.
 * @param hub - Session registry.
 * @returns Nothing; lifecycle is event-driven.
 *
 * @example
 * ```typescript
 * // inside the upgrade handler, after cookie authentication:
 * handleLiveConnection(ws, user, ports, hub);
 * ```
 */
const handleLiveConnection = (
  socket: WebSocket,
  user: LayoutSessionUser,
  ports: LayoutSessionGatewayPorts,
  hub: LayoutSessionHub,
): void => {
  let layoutUid: string | null = null;
  let alive = true;

  const heartbeat = setInterval(() => {
    const session = layoutUid !== null ? hub.get(layoutUid) : null;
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
    if (layoutUid !== null) hub.touch(layoutUid);
  });

  socket.on("close", (): void => {
    clearInterval(heartbeat);
    if (layoutUid !== null) {
      const session = hub.get(layoutUid);
      if (session !== null && session.socket === socket) {
        for (const agent of session.pairedAgents.values()) {
          void Promise.resolve(
            ports.auditAgentDetached?.({
              companyUid: session.companyUid,
              userUid: session.userUid,
              layoutUid,
              agentKey: agent.agentKey,
              reason: "ws-close",
            }),
          ).catch((error: unknown) => {
            logger.warn("Agent detach audit failed", { layoutUid, agentKey: agent.agentKey, error });
          });
        }
      }
      hub.unregisterIfSocket(layoutUid, socket);
    }
  });

  socket.on("error", (): void => {
    socket.terminate();
  });

  const register = async (hello: HelloMessage): Promise<void> => {
    const owned = await ports.isLayoutOwnedByCompany(hello.layoutUid, user.companyUid);
    const mcpLimit = owned ? await ports.getMcpLimit(user.companyUid) : MCP_LIMIT_UNLIMITED;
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
    hub.register(session);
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
        if (layoutUid !== null) hub.acceptState(layoutUid, frame);
        break;
      case "res":
        if (layoutUid !== null) hub.acceptResponse(layoutUid, frame as ResMessage);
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
  ports: LayoutSessionGatewayPorts,
  hub: LayoutSessionHub,
  path: string,
): void => {
  const requestPath = (req.url ?? "").split("?")[0];
  if (requestPath !== path) {
    socket.destroy();
    return;
  }
  const token = readCookie(req.headers.cookie, ACCESS_COOKIE);
  if (token === null) {
    socket.destroy();
    return;
  }
  void ports
    .verifyAccessToken(token)
    .then((user) => {
      if (user === null) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        handleLiveConnection(ws, user, ports, hub);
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
 * agents never connect here directly (they go through MCP).
 *
 * Hosts inject their auth, layout ownership, MCP limit, and audit adapters
 * through {@link LayoutSessionGatewayPorts}.
 *
 * @param server - HTTP server returned by `app.listen(...)`.
 * @param ports - Host-supplied adapters and optional path/hub overrides.
 * @returns Nothing; the gateway lives for the server's lifetime.
 * @throws 없음
 *
 * @example
 * ```typescript
 * const server = app.listen(PORT, onReady);
 * attachLayoutSessionGateway(server, ctsLayoutSessionPorts);
 * ```
 */
export const attachLayoutSessionGateway = (
  server: Server,
  ports: LayoutSessionGatewayPorts,
): void => {
  const wss = new WebSocketServer({ noServer: true });
  const path = ports.path ?? LAYOUT_SESSION_PATH;
  const hub = ports.hub ?? layoutSessionHub;
  server.on("upgrade", (req, socket, head) => {
    handleUpgrade(wss, req, socket, head, ports, hub, path);
  });
  logger.log("Layout session gateway attached", { path });
};
