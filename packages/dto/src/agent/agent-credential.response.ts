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
