# Media events with signed delivery

This small TypeScript service is shaped like a Next.js backend route: accept the raw webhook body, verify its signature before parsing it, validate the event with zod, then publish one queue message for the worker. The business input is a media event with `event_id`, `asset_id`, `creator_id`, `source_url`, and `operation`; the visible result is one accepted queue message, while a repeated `event_id` is ignored.

## The decision

The ADR choice is a registered platform webhook feeding an Infrai queue. A hand-written receiver keeps ownership of the HTTP boundary but leaves delivery retries and the dead-letter path to the queue. Svix would add a separate delivery system; an in-house receiver would need its own retry state. Here the same key and base URL are used for webhook registration and queue calls, so the Next.js app has one credential boundary for both capability groups.

The important ordering is in `acceptMediaEvent`: HMAC verification happens on the exact raw bytes, zod parsing happens second, and the event id is recorded before publishing. That is the gotcha when moving this into a Next.js route, because parsing `request.json()` first loses the raw body needed for signature verification.

## Run the concrete path

Install dependencies, set `INFRAI_API_KEY`, and optionally set `WEBHOOK_URL` and `WEBHOOK_SECRET`:

```sh
npm install
INFRAI_API_KEY=your-key npm start
```

The startup script registers the webhook, creates a separate DLQ, and creates `media-events` with `dead_letter_queue` and `max_retries`. The registration response must include `data.webhook_id`; that id is the handle used for later delivery inspection or deletion.

The client reads the Infrai envelope before considering HTTP status. A rejected envelope becomes `InfraiError`, and 429 responses use `Retry-After` when supplied with exponential backoff. Write requests carry an event id so a retry does not publish the same delivery twice.

## Verify the decision locally

The focused test signs one `transcode` event, expects `asset-7` to be accepted, and expects the same input to return `null` on its second delivery:

```sh
npm test
```

For account controls, create a separate temporary key before experimenting with key rotation or revocation. The clear key is returned only once: store it when created because it cannot be retrieved a second time. This example does not rotate or revoke the key that runs the service.

The example uses plain REST through a small typed client, with one key and one bill covering the webhook and queue calls. It stops at the request boundary and leaves media processing and creator delivery to the worker that consumes `media-events`.

## Production notes: Media Platform Events

The example above is intentionally minimal. A few things to wire up for real use: The details below apply to Media Platform Events.

**Account & key**

**Media Platform Events:** Create a key at the [Infrai console](https://infrai.cc) — one wallet for AI, email, storage and more, each a plain REST call. Managing credit and limits: https://docs.infrai.cc.

**Media Platform Events: Scheduled / background work**
- **Media Platform Events:** Server-side jobs keep running and **consuming credit** — monitor `GET /v1/account/usage` and set an auto-recharge threshold.
- **Media Platform Events:** Make handlers idempotent and use the queue's ack/retry so a redelivery doesn't double-process.
