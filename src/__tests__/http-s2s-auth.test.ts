/**
 * HTTP transport fail-closed auth (CWE-306).
 *
 * Startup requires a real CONDUIT_S2S_SECRET unless MCP_ALLOW_INSECURE_DEV=1.
 * A known placeholder always refuses to start. /mcp rejects a missing or
 * invalid X-Gateway-S2S header. AUTH_MODE=gateway rejects requests that omit
 * vendor credential headers and must not fall back to LIONGARD_* in process.env.
 */

import { createHmac } from "node:crypto";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiongardCredentials } from "../utils/client.js";

const getClientMock = vi.hoisted(() => vi.fn());

vi.mock("../utils/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../utils/client.js")>();
  return {
    ...actual,
    getClient: getClientMock,
  };
});

import { KNOWN_PLACEHOLDER_SECRETS, startHttpTransport } from "../index.js";

const S2S_SECRET = "test-s2s-fail-closed-secret-do-not-use-in-prod";
const ENV_API_KEY = "env-api-key-must-not-be-used";
const ENV_INSTANCE = "env-instance-must-not-be-used";
const HEADER_API_KEY = "header-api-key";
const HEADER_INSTANCE = "header-instance.example";

const PLACEHOLDER_MESSAGE =
  "Refusing to start HTTP server: CONDUIT_S2S_SECRET is a known placeholder. " +
  "Generate a secret with `openssl rand -hex 32` and set CONDUIT_S2S_SECRET to that value.";

const ENV_KEYS = [
  "CONDUIT_S2S_SECRET",
  "MCP_ALLOW_INSECURE_DEV",
  "MCP_HTTP_PORT",
  "MCP_HTTP_HOST",
  "AUTH_MODE",
  "LIONGARD_API_KEY",
  "LIONGARD_INSTANCE",
  "MCP_TRANSPORT",
] as const;

const savedEnv = new Map<string, string | undefined>();
const servers: Server[] = [];

function mintS2sHeader(secret: string, unixSeconds = Math.floor(Date.now() / 1000)): string {
  const message = `t=${unixSeconds}`;
  const hex = createHmac("sha256", secret).update(message).digest("hex");
  return `${message},v1=${hex}`;
}

function silenceLogs(): { errors: string[] } {
  const errors: string[] = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    errors.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
  });
  return { errors };
}

function assertNoSecrets(logged: string): void {
  expect(logged).not.toContain(S2S_SECRET);
  expect(logged).not.toContain(ENV_API_KEY);
  expect(logged).not.toContain(ENV_INSTANCE);
  expect(logged).not.toContain(HEADER_API_KEY);
}

function refuseExit(): void {
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    throw new Error(`process.exit:${String(code)}`);
  }) as typeof process.exit);
}

async function listen(): Promise<{ server: Server; port: number; address: string }> {
  const server = await startHttpTransport();
  servers.push(server);
  const bound = server.address();
  if (!bound || typeof bound === "string") {
    throw new Error("HTTP server did not bind a TCP port");
  }
  return { server, port: bound.port, address: bound.address };
}

function mcpHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...extra,
  };
}

const listCall = {
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name: "liongard_environments_list", arguments: {} },
};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    if (!savedEnv.has(key)) savedEnv.set(key, process.env[key]);
    delete process.env[key];
  }
  process.env.MCP_HTTP_PORT = "0";
  process.env.LIONGARD_API_KEY = ENV_API_KEY;
  process.env.LIONGARD_INSTANCE = ENV_INSTANCE;
  getClientMock.mockImplementation(async (creds?: LiongardCredentials) => {
    if (!creds) {
      throw new Error("getClient fell back to environment credentials");
    }
    return {
      environments: {
        list: vi.fn().mockResolvedValue({ items: [] }),
      },
    };
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  while (servers.length > 0) {
    const server = servers.pop();
    if (!server?.listening) continue;
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
  for (const key of ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("HTTP startup fails closed", () => {
  it("refuses to start when CONDUIT_S2S_SECRET is unset", async () => {
    const { errors } = silenceLogs();
    refuseExit();

    await expect(startHttpTransport()).rejects.toThrow("process.exit:1");
    const logged = errors.join("\n");
    expect(logged).toContain("Refusing to start HTTP server: CONDUIT_S2S_SECRET is empty.");
    expect(logged).toContain("MCP_ALLOW_INSECURE_DEV=1");
    assertNoSecrets(logged);
  });

  it("still refuses when MCP_ALLOW_INSECURE_DEV is not exactly 1", async () => {
    process.env.MCP_ALLOW_INSECURE_DEV = "true";
    const { errors } = silenceLogs();
    refuseExit();

    await expect(startHttpTransport()).rejects.toThrow("process.exit:1");
    expect(errors.join("\n")).toContain("CONDUIT_S2S_SECRET is empty");
  });

  it("treats a whitespace-only secret as empty", async () => {
    process.env.CONDUIT_S2S_SECRET = "   ";
    silenceLogs();
    refuseExit();
    await expect(startHttpTransport()).rejects.toThrow("process.exit:1");
  });

  it.each([false, true])(
    "refuses a 31-character secret after trimming (insecure dev enabled: %s)",
    async (insecureDev) => {
      const secret = "x".repeat(31);
      process.env.CONDUIT_S2S_SECRET = insecureDev ? ` ${secret} ` : secret;
      if (insecureDev) process.env.MCP_ALLOW_INSECURE_DEV = "1";
      const { errors } = silenceLogs();
      refuseExit();

      await expect(startHttpTransport()).rejects.toThrow("process.exit:1");
      const logged = errors.join("\n");
      expect(logged).toContain("CONDUIT_S2S_SECRET is shorter than 32 characters");
      expect(logged).not.toContain(secret);
    }
  );

  it("starts with a 32-character secret", async () => {
    process.env.CONDUIT_S2S_SECRET = "x".repeat(32);
    silenceLogs();
    const { server } = await listen();
    expect(server.listening).toBe(true);
  });

  it.each([...KNOWN_PLACEHOLDER_SECRETS])(
    "refuses known placeholder %s and does not log it",
    async (placeholder) => {
      process.env.CONDUIT_S2S_SECRET = placeholder;
      const { errors } = silenceLogs();
      refuseExit();

      await expect(startHttpTransport()).rejects.toThrow("process.exit:1");
      const logged = errors.join("\n");
      expect(logged).toContain(PLACEHOLDER_MESSAGE);
      expect(logged.replace(PLACEHOLDER_MESSAGE, "")).not.toContain(placeholder);
      assertNoSecrets(logged);
    }
  );

  it("refuses a placeholder even when MCP_ALLOW_INSECURE_DEV=1 and does not log it", async () => {
    process.env.CONDUIT_S2S_SECRET = "  Your-S2S-Secret  ";
    process.env.MCP_ALLOW_INSECURE_DEV = "1";
    process.env.MCP_HTTP_HOST = "127.0.0.1";
    const { errors } = silenceLogs();
    refuseExit();

    await expect(startHttpTransport()).rejects.toThrow("process.exit:1");
    const logged = errors.join("\n");
    expect(logged).toContain("known placeholder");
    expect(logged).not.toContain("Your-S2S-Secret");
    expect(logged).not.toContain("your-s2s-secret");
  });

  it("starts on 127.0.0.1 with a warning when MCP_ALLOW_INSECURE_DEV=1", async () => {
    process.env.MCP_ALLOW_INSECURE_DEV = "1";
    const { errors } = silenceLogs();
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`process.exit:${String(code)}`);
    }) as typeof process.exit);

    const { address } = await listen();
    expect(exitSpy).not.toHaveBeenCalled();
    expect(address).toBe("127.0.0.1");
    const logged = errors.join("\n");
    expect(logged).toContain("SECURITY WARNING");
    expect(logged).toContain("MCP_ALLOW_INSECURE_DEV=1");
    expect(logged).toContain("DISABLED");
    expect(logged).toContain("127.0.0.1");
    assertNoSecrets(logged);
  });

  it("forces 127.0.0.1 and logs when the dev bypass host is another loopback name", async () => {
    process.env.MCP_ALLOW_INSECURE_DEV = "1";
    process.env.MCP_HTTP_HOST = "localhost";
    const { errors } = silenceLogs();

    const { address } = await listen();
    expect(address).toBe("127.0.0.1");
    const logged = errors.join("\n");
    expect(logged).toContain("MCP_HTTP_HOST=localhost");
    expect(logged).toContain("binds 127.0.0.1 only");
    assertNoSecrets(logged);
  });

  it("refuses the dev bypass when MCP_HTTP_HOST is not loopback", async () => {
    process.env.MCP_ALLOW_INSECURE_DEV = "1";
    process.env.MCP_HTTP_HOST = "0.0.0.0";
    const { errors } = silenceLogs();
    refuseExit();

    await expect(startHttpTransport()).rejects.toThrow("process.exit:1");
    const logged = errors.join("\n");
    expect(logged).toContain("MCP_HTTP_HOST=0.0.0.0 is not loopback");
    expect(logged).toContain("only binds 127.0.0.1");
    assertNoSecrets(logged);
  });

  it("honors MCP_HTTP_HOST=0.0.0.0 when a real secret is set", async () => {
    process.env.CONDUIT_S2S_SECRET = S2S_SECRET;
    process.env.MCP_HTTP_HOST = "0.0.0.0";
    const { errors } = silenceLogs();

    const { address } = await listen();
    expect(address).toBe("0.0.0.0");
    expect(errors.join("\n")).not.toContain("not loopback");
    assertNoSecrets(errors.join("\n"));
  });

  it("keeps the 0.0.0.0 default when a real secret is set and MCP_HTTP_HOST is unset", async () => {
    process.env.CONDUIT_S2S_SECRET = S2S_SECRET;
    const { errors } = silenceLogs();

    const { address } = await listen();
    expect(address).toBe("0.0.0.0");
    assertNoSecrets(errors.join("\n"));
  });
});

describe("HTTP /mcp authentication", () => {
  async function postMcp(port: number, headers: Record<string, string>): Promise<Response> {
    return fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: mcpHeaders(headers),
      body: JSON.stringify(listCall),
    });
  }

  it("returns 401 when the S2S header is missing or invalid and does not read credentials", async () => {
    process.env.CONDUIT_S2S_SECRET = S2S_SECRET;
    process.env.AUTH_MODE = "gateway";
    process.env.MCP_HTTP_HOST = "127.0.0.1";
    const { errors } = silenceLogs();
    const { port } = await listen();
    assertNoSecrets(errors.join("\n"));

    const credentialHeaders = {
      "x-liongard-api-key": HEADER_API_KEY,
      "x-liongard-instance": HEADER_INSTANCE,
    };

    const missing = await postMcp(port, credentialHeaders);
    expect(missing.status).toBe(401);
    const missingBody = (await missing.json()) as { error: string };
    expect(missingBody.error).toContain("X-Gateway-S2S");
    expect(JSON.stringify(missingBody)).not.toContain(ENV_API_KEY);
    expect(JSON.stringify(missingBody)).not.toContain(S2S_SECRET);
    expect(JSON.stringify(missingBody)).not.toContain(HEADER_API_KEY);

    const invalid = await postMcp(port, {
      ...credentialHeaders,
      "x-gateway-s2s": mintS2sHeader("wrong-secret-for-signature-verification"),
    });
    expect(invalid.status).toBe(401);
    const invalidBody = (await invalid.json()) as { error: string };
    expect(invalidBody.error).toContain("X-Gateway-S2S");
    expect(getClientMock).not.toHaveBeenCalled();
  });

  it("returns 401 in gateway mode without credential headers and does not use env credentials", async () => {
    process.env.CONDUIT_S2S_SECRET = S2S_SECRET;
    process.env.AUTH_MODE = "gateway";
    process.env.MCP_HTTP_HOST = "127.0.0.1";
    silenceLogs();
    const { port } = await listen();

    const response = await postMcp(port, { "x-gateway-s2s": mintS2sHeader(S2S_SECRET) });
    const body = (await response.json()) as { error: string; required: string[] };

    expect(response.status).toBe(401);
    expect(body.error).toBe("Missing credentials");
    expect(body.required).toEqual(["X-Liongard-API-Key", "X-Liongard-Instance"]);
    expect(JSON.stringify(body)).not.toContain(ENV_API_KEY);
    expect(JSON.stringify(body)).not.toContain(ENV_INSTANCE);
    expect(JSON.stringify(body)).not.toContain(S2S_SECRET);
    expect(getClientMock).not.toHaveBeenCalled();

    const partial = await postMcp(port, {
      "x-gateway-s2s": mintS2sHeader(S2S_SECRET),
      "x-liongard-api-key": HEADER_API_KEY,
    });
    expect(partial.status).toBe(401);
    expect(getClientMock).not.toHaveBeenCalled();
  });

  it("accepts a valid S2S header plus credential headers and uses those credentials", async () => {
    process.env.CONDUIT_S2S_SECRET = S2S_SECRET;
    process.env.AUTH_MODE = "gateway";
    process.env.MCP_HTTP_HOST = "127.0.0.1";
    silenceLogs();
    const { port } = await listen();

    const response = await postMcp(port, {
      "x-gateway-s2s": mintS2sHeader(S2S_SECRET),
      "x-liongard-api-key": HEADER_API_KEY,
      "x-liongard-instance": HEADER_INSTANCE,
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(JSON.stringify(body)).not.toContain(ENV_API_KEY);
    expect(JSON.stringify(body)).not.toContain(ENV_INSTANCE);
    expect(JSON.stringify(body)).not.toContain(S2S_SECRET);
    expect(getClientMock).toHaveBeenCalledWith({
      apiKey: HEADER_API_KEY,
      instance: HEADER_INSTANCE,
    });
  });

  it("serves /health without authentication and without reading credentials", async () => {
    process.env.CONDUIT_S2S_SECRET = S2S_SECRET;
    process.env.AUTH_MODE = "gateway";
    process.env.MCP_HTTP_HOST = "127.0.0.1";
    silenceLogs();
    const { port } = await listen();

    const response = await fetch(`http://127.0.0.1:${port}/health`);
    const body = (await response.json()) as { status: string; authMode: string };

    expect(response.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.authMode).toBe("gateway");
    expect(JSON.stringify(body)).not.toContain(ENV_API_KEY);
    expect(JSON.stringify(body)).not.toContain(ENV_INSTANCE);
    expect(JSON.stringify(body)).not.toContain(S2S_SECRET);
    expect(getClientMock).not.toHaveBeenCalled();
  });
});

describe("HTTP mode validation", () => {
  it("refuses an unknown mode at startup", async () => {
    process.env.CONDUIT_S2S_SECRET = S2S_SECRET;
    process.env.AUTH_MODE = "other";
    const { errors } = silenceLogs();
    refuseExit();
    await expect(startHttpTransport()).rejects.toThrow("process.exit:1");
    expect(errors.join("\n")).toContain('Invalid AUTH_MODE: expected "env" or "gateway".');
  });
  it.each([undefined, "", "env", "gateway"])("starts with mode %s", async (mode) => {
    process.env.CONDUIT_S2S_SECRET = S2S_SECRET;
    if (mode !== undefined) process.env.AUTH_MODE = mode;
    silenceLogs();
    const { server } = await listen();
    expect(server.listening).toBe(true);
  });
});
