// Sending queued notifications to phones. Runs once a minute from the
// Worker's scheduled handler (workers/app.ts), and only when the VAPID keys
// and the server secret are set up (see docs/PUSH-NOTIFICATIONS.md).
import { env } from "cloudflare:workers";
import { getServerSecret, serverClient } from "../payments/gateways.server";
import { pushMessage, type PushRow } from "./push";
import { isValidSubscription, sendPush, type VapidKeys } from "./webpush";

type PushEnv = { VAPID_PUBLIC_KEY?: string; VAPID_PRIVATE_KEY?: string; VAPID_SUBJECT?: string };
const e = () => env as unknown as PushEnv;

/** The public half of the VAPID key (safe to send to the browser), or null if push is not set up. */
export function getVapidPublicKey(): string | null {
  const k = e().VAPID_PUBLIC_KEY?.trim();
  return k && /^[A-Za-z0-9_-]{80,100}$/.test(k) ? k : null;
}

function getVapid(): VapidKeys | null {
  const publicKey = getVapidPublicKey();
  const privateKey = e().VAPID_PRIVATE_KEY?.trim();
  const subject = e().VAPID_SUBJECT?.trim() || "mailto:lematapps@gmail.com";
  if (!publicKey || !privateKey || !/^[A-Za-z0-9_-]{40,50}$/.test(privateKey)) return null;
  return { publicKey, privateKey, subject };
}

export function isPushConfigured() {
  return getVapid() !== null && getServerSecret() !== null;
}

/** Sends one batch. Returns counts for the logs. */
export async function sendQueuedPushes(fetchImpl: typeof fetch = fetch) {
  const vapid = getVapid();
  const secret = getServerSecret();
  if (!vapid || !secret) return { sent: 0, failed: 0, removed: 0, skipped: true };

  const db = serverClient();
  const { data, error } = await db.rpc("server_take_push_batch", { server_secret: secret, max_rows: 50 });
  if (error) {
    console.error("push: could not read the queue", error.message);
    return { sent: 0, failed: 0, removed: 0, skipped: false };
  }
  const rows = (data as PushRow[] | null) ?? [];
  let sent = 0;
  let failed = 0;
  const gone: string[] = [];

  // A few at a time, so one slow push service doesn't hold up the rest
  for (let i = 0; i < rows.length; i += 6) {
    await Promise.all(rows.slice(i, i + 6).map(async (row) => {
      const endpoint = row.endpoint;
      if (!isValidSubscription(row)) { gone.push(endpoint); return; }
      try {
        const r = await sendPush(row, pushMessage(row), vapid, fetchImpl);
        if (r.ok) sent++;
        else { failed++; if (r.gone) gone.push(row.endpoint); }
      } catch (err) {
        failed++;
        console.error("push: send failed", (err as Error).message);
      }
    }));
  }
  let removed = 0;
  if (gone.length > 0) {
    const { data: n } = await db.rpc("server_drop_push_subscriptions", { server_secret: secret, endpoints: gone });
    removed = typeof n === "number" ? n : 0;
  }
  return { sent, failed, removed, skipped: false };
}
