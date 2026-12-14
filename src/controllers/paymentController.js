import axios from "axios";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import db from "../db/database.js";
import express from "express";
import { receiveXenditWebhook } from "../controllers/paymentController.js";

const router = express.Router();

router.post("/webhook", receiveXenditWebhook);

export default router;

const get = (sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
});
const run = (sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function onRun(error, result) {
    if (error) reject(error);
    else resolve({ id: result.rows?.[0]?.id, rowCount: result.rowCount });
  });
});

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function sandboxConfiguration() {
  const key = process.env.XENDIT_SECRET_KEY || "";
  const sandboxKey = /^xnd_development[-_]/.test(key) &&
    !/replace-with|your[-_ ]test[-_ ]key/i.test(key);
  if (process.env.XENDIT_MODE !== "sandbox" || !sandboxKey) {
    throw fail(503, "Test payments are not configured. Only Xendit sandbox credentials are accepted.");
  }
  return key;}

function paymentRedirects(orderId) {
  const baseUrl = process.env.PUBLIC_BASE_URL?.replace(/\/+$/, "");
  const makeUrl = (configuredUrl, outcome) => {
    const source = configuredUrl || (baseUrl ? `${baseUrl}/payment.html` : "");
    if (!source) return undefined;
    try {
      const url = new URL(source, baseUrl);
      if (url.protocol !== "https:" && url.hostname !== "localhost") return undefined;
      url.searchParams.set("id", String(orderId));
      url.searchParams.set(outcome, "1");
      return url.toString();
    } catch {
      return undefined;
    }
  };
  return {
    success_redirect_url: makeUrl(process.env.PAYMENT_SUCCESS_URL, "success"),
    failure_redirect_url: makeUrl(process.env.PAYMENT_FAILURE_URL, "failure")
  };
}

export async function createPayment(req, res) {
  if (!Number.isSafeInteger(req.body?.orderId) || req.body.orderId < 1) {
    throw fail(400, "Provide a valid job order ID.");
  }
  const order = await get(
    `SELECT id, order_number, customer_id, total_price, payment_status
     FROM job_orders WHERE id = $1`,
    [req.body.orderId]
  );
  if (!order) throw fail(404, "Job order was not found.");
  if (Number(order.customer_id) !== Number(req.auth.userId)) throw fail(403, "You can only pay for your own job orders.");
  if (["PAID", "COMPLETED"].includes(String(order.payment_status).toUpperCase())) {
    throw fail(409, "This job order has already been paid.");
  }
  const verifiedPayment = await get(
    `SELECT id FROM payments
     WHERE job_order_id = $1 AND provider = 'xendit-sandbox' AND status = 'Succeeded'
     ORDER BY id DESC LIMIT 1`,
    [order.id]
  );
  if (verifiedPayment) {
    await run(
      "UPDATE job_orders SET payment_status = 'Paid', updated_at = CURRENT_TIMESTAMP WHERE id = $1",
      [order.id]
    );
    throw fail(409, "This job order has already been paid.");
  }
  if (!Number.isFinite(order.total_price) || order.total_price <= 0) throw fail(409, "This order does not have a payable total.");

  const secret = sandboxConfiguration();
  const existingPayment = await get(
    `SELECT id, amount, reference_no, checkout_url, status FROM payments
     WHERE job_order_id = $1 AND provider = 'xendit-sandbox' AND status = 'Pending'
     ORDER BY id DESC LIMIT 1`,
    [order.id]
  );
  if (existingPayment?.checkout_url) {
    return res.status(200).json({
      payment: {
        id: existingPayment.id,
        amount: existingPayment.amount,
        referenceNo: existingPayment.reference_no,
        checkoutUrl: existingPayment.checkout_url,
        status: existingPayment.status,
        testMode: true
      }
    });
  }
  const externalId = `PS-${order.order_number}-${randomUUID()}`;
  const inserted = await run(
    `INSERT INTO payments (job_order_id, amount, provider, reference_no, status)
     VALUES ($1, $2, 'xendit-sandbox', $3, 'Pending') RETURNING id`,
    [order.id, order.total_price, externalId]
  );
  try {
    const redirectUrls = Object.fromEntries(
      Object.entries(paymentRedirects(order.id)).filter(([, value]) => value)
    );
    const response = await axios.post(
      "https://api.xendit.co/v2/invoices",
      {
        external_id: externalId,
        amount: order.total_price,
        description: `Print Shop order ${order.order_number}`,
        currency: "PHP",
        ...redirectUrls
      },
      { auth: { username: secret, password: "" }, timeout: 10000 }
    );
    if (typeof response.data?.invoice_url !== "string" || !response.data.invoice_url.startsWith("https://")) {
      throw new Error("Xendit returned an invalid hosted checkout URL.");
    }
    await run(
      `UPDATE payments
       SET checkout_url = $1, provider_invoice_id = $2, updated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [response.data.invoice_url, response.data.id || null, inserted.id]
    );
    await run(
      "UPDATE job_orders SET payment_status = 'Pending', updated_at = CURRENT_TIMESTAMP WHERE id = $1",
      [order.id]
    );
    return res.status(201).json({
      payment: {
        id: inserted.id,
        amount: order.total_price,
        referenceNo: externalId,
        checkoutUrl: response.data.invoice_url,
        status: "Pending",
        testMode: true
      }
    });
  } catch (cause) {
    console.error("Xendit sandbox invoice request failed.", {
      httpStatus: cause.response?.status ?? null,
      providerCode: typeof cause.response?.data?.error_code === "string"
        ? cause.response.data.error_code
        : (typeof cause.code === "string" ? cause.code : "UNKNOWN")
    });
    await run(
      "UPDATE payments SET status = 'Failed', updated_at = CURRENT_TIMESTAMP WHERE id = $1",
      [inserted.id]
    );
    await run(
      "UPDATE job_orders SET payment_status = 'Failed', updated_at = CURRENT_TIMESTAMP WHERE id = $1",
      [order.id]
    );
    if (cause.status) throw cause;
    const error = new Error("Xendit test checkout could not be created. Check the sandbox configuration and try again.");
    error.status = 502;
    throw error;
  }
}

export async function receiveXenditWebhook(req, res) {
  const expected = process.env.XENDIT_CALLBACK_TOKEN || "";
  const supplied = req.get("x-callback-token") || "";
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  const valid = expectedBuffer.length > 0 && expectedBuffer.length === suppliedBuffer.length &&
    timingSafeEqual(expectedBuffer, suppliedBuffer);
  if (!valid) throw fail(401, "Payment callback could not be verified.");
  const { external_id: externalId, status, id: invoiceId } = req.body || {};
  if (typeof externalId !== "string" || typeof status !== "string" || typeof invoiceId !== "string") {
    throw fail(400, "Payment callback is missing required fields.");
  }
  const mapped = ({
    PAID: "Succeeded",
    SETTLED: "Succeeded",
    EXPIRED: "Failed",
    VOIDED: "Cancelled",
    CANCELLED: "Cancelled"
  })[status.toUpperCase()];
  if (!mapped) return res.status(200).json({ received: true, ignored: true });
  const payment = await get(
    `SELECT id, job_order_id, amount, status, provider_invoice_id
     FROM payments WHERE reference_no = $1 AND provider = 'xendit-sandbox'`,
    [externalId]
  );
  if (!payment) return res.status(404).json({ error: "Matching test payment was not found." });
  if (payment.provider_invoice_id && payment.provider_invoice_id !== invoiceId) {
    throw fail(400, "Payment callback invoice ID does not match the saved payment.");
  }
  if (mapped === "Succeeded") {
    const receivedAmount = req.body?.paid_amount ?? req.body?.amount;
    if (receivedAmount !== undefined &&
        (!Number.isFinite(Number(receivedAmount)) ||
         Math.round(Number(receivedAmount) * 100) !== Math.round(Number(payment.amount) * 100))) {
      throw fail(400, "Payment callback amount does not match the saved order.");
    }
    if (req.body?.currency && req.body.currency !== "PHP") {
      throw fail(400, "Payment callback currency does not match the order.");
    }
  }
  const eventId = createHmac("sha256", process.env.XENDIT_CALLBACK_TOKEN)
    .update(`${invoiceId}:${status.toUpperCase()}`).digest("hex");
  if (payment.status === mapped) {
    if (mapped === "Succeeded") {
      await run(
        "UPDATE job_orders SET payment_status = 'Paid', updated_at = CURRENT_TIMESTAMP WHERE id = $1",
        [payment.job_order_id]
      );
    }
    return res.status(200).json({ received: true, duplicate: true });
  }
  const changed = await run(
    `UPDATE payments SET status = $1, provider_event_id = $2, updated_at = CURRENT_TIMESTAMP
     WHERE id = $3 AND status = 'Pending'`,
    [mapped, eventId, payment.id]
  );
  if (changed.rowCount === 0) return res.status(200).json({ received: true, duplicate: true });
  await run(
    `UPDATE job_orders SET payment_status = $1, updated_at = CURRENT_TIMESTAMP
     WHERE id = $2 AND payment_status != 'Paid'`,
    [mapped === "Succeeded" ? "Paid" : mapped, payment.job_order_id]
  );
  return res.status(200).json({ received: true });
}
