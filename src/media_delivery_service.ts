import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const BASE_URL = "https://api.infrai.cc";
const EVENT_PATH = "/v1/queue/publish";
const QUEUE_PATH = "/v1/queue/create";
const REGISTER_PATH = "/v1/account/webhooks/register";
const REGISTERED_CAPABILITY = "account.webhooks.register";

type Envelope<T> = { ok: boolean; data?: T; error?: { code?: string; message?: string }; metadata?: unknown };

export class InfraiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export class InfraiClient {
  private key: string;
  constructor(key: string) { this.key = key; }

  async request<T>(path: string, method: string, body?: unknown): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await fetch(`${BASE_URL}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.key}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      const env = await response.json() as Envelope<T>;
      if (env.ok) return env.data as T;
      if (response.status === 429 && attempt < 2) {
        const retryAfter = Number(response.headers.get("retry-after") ?? "0");
        const delay = retryAfter > 0 ? retryAfter * 1000 : 250 * (2 ** attempt);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      throw new InfraiError(env.error?.code ?? "REQUEST_REJECTED", env.error?.message ?? "Request rejected", response.status);
    }
    throw new Error("Request retry budget exhausted");
  }
}

const mediaEvent = z.object({
  event_id: z.string().min(1),
  asset_id: z.string().min(1),
  creator_id: z.string().min(1),
  source_url: z.string().url(),
  operation: z.enum(["transcode", "deliver"])
});
export type MediaEvent = z.infer<typeof mediaEvent>;

export function verifySignature(rawBody: string, signature: string, secret: string): boolean {
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const actual = Buffer.from(signature, "utf8");
  const wanted = Buffer.from(expected, "utf8");
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

export function acceptMediaEvent(rawBody: string, signature: string, secret: string, seen: Set<string>): MediaEvent | null {
  if (!verifySignature(rawBody, signature, secret)) return null;
  const parsed = mediaEvent.safeParse(JSON.parse(rawBody));
  if (!parsed.success || seen.has(parsed.data.event_id)) return null;
  seen.add(parsed.data.event_id);
  return parsed.data;
}

export async function provisionMediaWorkflow(client: InfraiClient, callbackUrl: string) {
  const webhook = await client.request<{ webhook_id: string; secret?: string }>(REGISTER_PATH, "POST", {
    url: callbackUrl,
    events: ["video.job.completed", "video.job.failed"],
    description: "media processing delivery",
    secret: process.env.WEBHOOK_SECRET
  });
  if (!webhook.webhook_id) throw new Error("Webhook registration did not return webhook_id");
  const queue = await client.request<{ name?: string }>(QUEUE_PATH, "POST", { name: "media-events-dlq" });
  await client.request(QUEUE_PATH, "POST", { name: "media-events", dead_letter_queue: queue.name ?? "media-events-dlq", max_retries: 5 });
  return { webhookId: webhook.webhook_id, secret: webhook.secret ?? process.env.WEBHOOK_SECRET ?? "" };
}

export async function publishMediaEvent(client: InfraiClient, event: MediaEvent) {
  return client.request(EVENT_PATH, "POST", { queue: "media-events", payload: event, idempotency_key: event.event_id });
}

export async function main() {
  const key = process.env.INFRAI_API_KEY;
  if (!key) throw new Error("Set INFRAI_API_KEY before starting the service");
  const client = new InfraiClient(key);
  const workflow = await provisionMediaWorkflow(client, process.env.WEBHOOK_URL ?? "https://example.com/webhooks/media");
  console.log(JSON.stringify({ webhook_id: workflow.webhookId, queue: "media-events" }));
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((error: Error) => { console.error(error.message); process.exitCode = 1; });
