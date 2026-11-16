import type { AgentScope } from "./agent-credential.schema.js";

/** Credential metadata safe to return from list/update endpoints. */
export type AgentCredentialResponse = {
  uid: string;
  userUid: string;
  /** Delegating user's display name; null when unavailable. */
  userName: string | null;
  name: string;
  keyId: string;
  scopes: string[];
  isUse: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
};

/** Issuance result — `secret` is present exactly once and never persisted. */
export type IssuedAgentCredentialResponse = AgentCredentialResponse & {
  secret: string;
};

/** Short-lived bearer token returned by `POST /agent/token`. */
export type AgentTokenResponse = {
  token: string;
  expiresIn: number;
  claims: {
    sub: string;
    companyUid: string;
    userUid: string;
    keyId: string;
    scope: AgentScope[];
  };
};
