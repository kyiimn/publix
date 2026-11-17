/** One delegation grant as exposed by the admin and self-service APIs. */
export type AgentGrantResponse = {
  uid: string;
  clientUid: string;
  clientId: string;
  clientName: string;
  /** True when the client can use the client_credentials grant. */
  isMachine: boolean;
  userUid: string;
  userName: string | null;
  scopes: string[];
  isUse: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  consentedAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
  createdAt: string;
};
