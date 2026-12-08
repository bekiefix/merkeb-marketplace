// Is the assistant switched on? Read for every page (cached for a minute).
import { serverClient, getServerSecret } from "../payments/gateways.server";
import { getAnthropicKey } from "./assistant.server";

let cached: { on: boolean; at: number } | null = null;

export async function assistantOn(): Promise<boolean> {
  if (!getAnthropicKey() || !getServerSecret()) return false;
  if (cached && Date.now() - cached.at < 60_000) return cached.on;
  try {
    const { data } = await serverClient().rpc("assistant_enabled");
    cached = { on: data === true, at: Date.now() };
  } catch {
    cached = { on: false, at: Date.now() };
  }
  return cached.on;
}
