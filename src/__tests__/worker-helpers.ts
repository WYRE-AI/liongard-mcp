import { createHmac } from "node:crypto";
import worker, { type Env } from "../worker.js";

export const secret = "worker-test-signing-key-for-local-tests";
export const configured = { CONDUIT_S2S_SECRET: secret };

export function sign(key = secret, seconds = Math.floor(Date.now() / 1000)) {
  const timestamp = `t=${seconds}`;
  const signature = createHmac("sha256", key).update(timestamp).digest("hex");
  return `${timestamp},v1=${signature}`;
}

const MCP_HEADERS = {
  Accept: "application/json, text/event-stream",
  "Content-Type": "application/json",
};

export async function mcp(body: unknown, env: Env = {}, extraHeaders: Record<string, string> = {}): Promise<Response> {
  return worker.fetch(
    new Request("http://worker.local/mcp", {
      method: "POST",
      headers: { ...MCP_HEADERS, "X-Gateway-S2S": sign(), ...extraHeaders },
      body: JSON.stringify(body),
    }),
    { ...configured, ...env }
  );
}
