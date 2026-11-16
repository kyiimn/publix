import type { AgentContext } from "./agent-context";

declare global {
  namespace Express {
    interface Request {
      agent?: AgentContext;
    }
  }
}
