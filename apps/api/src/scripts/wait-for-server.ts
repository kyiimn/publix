/**
 * Waits until a locally booted server answers its health endpoint.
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
