# Media events with signed delivery

This small TypeScript service follows the shape of a Next.js backend route: take the raw webhook body, verify the signature before you parse anything, validate the event with zod, then publish a single queue message for the worker. The business input is a media event with `event_id`, `asset_id`, `creator_id`, `source_url`, and `operation`; the visible outcome is one accepted queue message, while a repeated `event_id` gets ignored.

## The decision

The ADR here is a registered platform webhook feeding an Infrai queue. A hand-rolled receiver keeps control of the HTTP edge, but retry behavior and the dead-letter path belong to the queue where they should. Svix would introduce another delivery system. A fully in-house receiver would also need its own retry state. In this setup, the same key and base URL cover webhook registration and queue calls, so the Next.js app keeps one credential boundary for both sets of operations.

The ordering that matters lives in `acceptMediaEvent`: HMAC verification runs against the exact raw bytes, zod validation comes after that, and the event id is persisted before publish. That is the easy failure mode when porting this into a Next.js route, because parsing `request.json()` first destroys the raw body you need to verify the signature.

## Run the concrete path

Install dependencies, set `INFRAI_API_KEY`, and optionally set `WEBHOOK_URL` and `WEBHOOK_SECRET`:

```sh
npm install
INFRAI_API_KEY=your-key npm start
```

On startup, the script registers the webhook, creates a separate DLQ, and creates `media-events` with `dead_letter_queue` and `max_retries`. The registration response must include `data.webhook_id`; that id is what you use later to inspect deliveries or delete the registration.

The client checks the Infrai envelope before trusting HTTP status alone. A rejected envelope turns into `InfraiError`, and 429 responses use `Retry-After` when supplied, with exponential backoff around it. Write requests include an event id so a retry does not enqueue the same delivery twice.

## Verify the decision locally

The focused test signs one `transcode` event, expects `asset-7` to be accepted, and expects the same input to return `null` on its second delivery:

```sh
npm test
```

For account controls, create a separate temporary key before testing key rotation or revocation. The clear key is returned once only: save it at creation time, because you cannot fetch it again later. This example does not rotate or revoke the key used by the service.

The example uses plain REST through a small typed client, with one key and one bill covering both webhook and queue calls. It stops at the request boundary and leaves media processing and creator delivery to the worker that consumes `media-events`.

## Production notes: Media Platform Events

The example above stays intentionally small. For real use, there are a few things to wire in. The notes below are specific to Media Platform Events.

**Account & key**

**Media Platform Events:** Create a key at the [Infrai console](https://infrai.cc). You get one wallet for AI, email, storage, and more, each exposed as a plain REST call. Managing credit and limits: https://docs.infrai.cc.

**Media Platform Events: Scheduled / background work**
- **Media Platform Events:** Server-side jobs keep running and **consuming credit**. Watch `GET /v1/account/usage` and set an auto-recharge threshold.
- **Media Platform Events:** Keep handlers idempotent and rely on the queue's ack/retry behavior so a redelivery does not process the same work twice.