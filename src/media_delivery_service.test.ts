import { createHmac } from "node:crypto";
import { strict as assert } from "node:assert";
import { acceptMediaEvent } from "./media_delivery_service.ts";

const event = JSON.stringify({ event_id: "evt-7", asset_id: "asset-7", creator_id: "creator-7", source_url: "https://cdn.example.test/raw.mp4", operation: "transcode" });
const signature = createHmac("sha256", "test-secret").update(event).digest("hex");
const seen = new Set<string>();
assert.equal(acceptMediaEvent(event, signature, "test-secret", seen)?.asset_id, "asset-7");
assert.equal(acceptMediaEvent(event, signature, "test-secret", seen), null);
console.log("duplicate media delivery is ignored");
