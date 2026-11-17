import * as bcrypt from "bcrypt";
import type { PrismaClient } from "@publix/db";
import { generateClientId, generateClientSecret, generateGrantUid } from "@/modules/oauth/token.util";

/**
 * Machine-credential helpers for the developer scripts.
 *
 * The scripts must exercise the same authentication surface as real clients, so
 * they no longer insert a legacy credential row: they create an OAuth machine
 * client plus its 1:1 grant, exchange `client_credentials` for a bearer token,
 * and clean both rows up afterwards.
 */

/** Credentials needed to obtain tokens and to clean up afterwards. */
export type MachineCredential = {
  clientId: string;
  clientSecret: string;
  clientUid: string;
  grantUid: string;
};

/** Scopes the scripts request. */
const SCRIPT_SCOPES = ["layout:read", "layout:write"];

/**
 * Creates a confidential machine client and its delegating grant.
 *
 * @param prisma - Prisma client.
 * @param input - Delegating user, company, and client name.
 * @returns Client credentials plus the created row ids.
 *
 * @example
 * ```typescript
 * const credential = await createMachineCredential(prisma, {
 *   userUid: user.uid,
 *   companyUid: user.dept.companyUid,
 *   name: "smoke",
 * });
 * ```
 */
export const createMachineCredential = async (
  prisma: PrismaClient,
  input: { userUid: string; companyUid: string; name: string },
): Promise<MachineCredential> => {
  const clientSecret = generateClientSecret();
  const client = await prisma.oAuthClient.create({
    data: {
      clientId: generateClientId(),
      clientSecretHash: await bcrypt.hash(clientSecret, 10),
      name: input.name,
      redirectUris: [],
      grantTypes: ["client_credentials", "refresh_token"],
      tokenAuthMethod: "client_secret_basic",
      registrationSource: "admin",
      isMachine: true,
    },
    select: { uid: true, clientId: true },
  });
  const grant = await prisma.agentGrant.create({
    data: {
      uid: generateGrantUid(),
      clientUid: client.uid,
      companyUid: input.companyUid,
      userUid: input.userUid,
      scopes: SCRIPT_SCOPES,
      consentedAt: new Date(),
    },
    select: { uid: true },
  });

  return {
    clientId: client.clientId,
    clientSecret,
    clientUid: client.uid,
    grantUid: grant.uid,
  };
};

/**
 * Waits until the locally booted server answers its health endpoint.
 *
 * @param baseUrl - Server origin.
 * @param attempts - Maximum probes before giving up.
 * @returns Promise resolved once `/ping` responds.
 * @throws {Error} When the server never becomes reachable.
 */
export const waitForServer = async (baseUrl: string, attempts = 50): Promise<void> => {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/ping`);
      if (response.ok) return;
    } catch {
      // Not listening yet; retry.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Server at ${baseUrl} did not become ready`);
};

/**
 * Exchanges machine-client credentials for a bearer token.
 *
 * @param baseUrl - API origin.
 * @param credential - Machine client credentials.
 * @returns The access token.
 * @throws {Error} When the token endpoint rejects the client.
 *
 * @example
 * ```typescript
 * const token = await fetchMachineAccessToken("http://localhost:3000", credential);
 * ```
 */
export const fetchMachineAccessToken = async (
  baseUrl: string,
  credential: MachineCredential,
): Promise<string> => {
  const basic = Buffer.from(`${credential.clientId}:${credential.clientSecret}`).toString("base64");
  const response = await fetch(`${baseUrl}/token`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${basic}`,
    },
    body: new URLSearchParams({ grant_type: "client_credentials" }).toString(),
  });
  const body = (await response.json()) as { access_token?: unknown };
  if (!response.ok || typeof body.access_token !== "string") {
    throw new Error(`token exchange failed (${String(response.status)})`);
  }
  return body.access_token;
};

/**
 * Removes the tokens, grant, and client created for a script run.
 *
 * @param prisma - Prisma client.
 * @param credential - Credential returned by {@link createMachineCredential}.
 * @returns Nothing.
 *
 * @example
 * ```typescript
 * await deleteMachineCredential(prisma, credential);
 * ```
 */
export const deleteMachineCredential = async (
  prisma: PrismaClient,
  credential: MachineCredential,
): Promise<void> => {
  await prisma.oAuthToken.deleteMany({ where: { clientUid: credential.clientUid } });
  await prisma.agentGrant.deleteMany({ where: { clientUid: credential.clientUid } });
  await prisma.oAuthClient.deleteMany({ where: { uid: credential.clientUid } });
};
