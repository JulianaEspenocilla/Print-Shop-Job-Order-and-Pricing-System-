import test from "node:test";
import assert from "node:assert/strict";
import { createEmailService } from "../src/services/emailService.js";

test("email provider success returns the provider message id (mocked)", async (t) => {
  let sentMessage;
  const send = t.mock.fn(async (message) => {
    sentMessage = message;
    return { data: { id: "mock-message-123" }, error: null };
  });
  const service = createEmailService({
    apiKey: () => "test-api-key",
    sender: () => "Print Shop <shop@example.test>",
    createClient: () => ({
      emails: { send }
    })
  });

  const result = await service.sendReadyEmail("customer@example.test", "<CODE-123>");
  assert.deepEqual(result, { id: "mock-message-123" });
  assert.equal(send.mock.callCount(), 1);
  assert.match(sentMessage.html, /&lt;CODE-123&gt;/);
});

test("completed-order email includes the order number, claim code, and pickup message", async (t) => {
  let sentMessage;
  const send = t.mock.fn(async (message) => {
    sentMessage = message;
    return { data: { id: "completed-message-456" }, error: null };
  });
  const service = createEmailService({
    apiKey: () => "test-api-key",
    sender: () => "Print Shop <shop@example.test>",
    createClient: () => ({ emails: { send } })
  });

  const result = await service.sendCompletedEmail(
    "customer@example.test",
    "ORDER-<123>",
    "PS-&CLAIM"
  );
  assert.deepEqual(result, { id: "completed-message-456" });
  assert.equal(sentMessage.subject, "Your print order is completed");
  assert.match(sentMessage.html, /ORDER-&lt;123&gt;/);
  assert.match(sentMessage.html, /PS-&amp;CLAIM/);
  assert.match(sentMessage.html, /completed and ready for pickup/i);
});

test("email provider rejection is returned to the caller (mocked)", async (t) => {
  const providerError = new Error("provider secret details");
  t.mock.method(console, "error", () => {});
  const send = t.mock.fn(async () => { throw providerError; });
  const service = createEmailService({
    apiKey: () => "test-api-key",
    createClient: () => ({ emails: { send } })
  });
  await assert.rejects(
    service.sendReadyEmail("customer@example.test", "CLAIM-123"),
    (error) => error === providerError
  );
  assert.equal(send.mock.callCount(), 1);
});

test("email service handles missing configuration and invalid email input", async () => {
  const service = createEmailService({ apiKey: () => "" });
  await assert.rejects(
    service.sendReadyEmail("customer@example.test", "CLAIM-123"),
    { status: 503 }
  );
  await assert.rejects(
    service.sendReadyEmail("not-an-email", "CLAIM-123"),
    { status: 400 }
  );
});
