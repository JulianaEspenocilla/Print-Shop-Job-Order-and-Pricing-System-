import { Resend } from "resend";

export function createEmailService({
  apiKey = () => process.env.RESEND_API_KEY,
  sender = () => process.env.EMAIL_FROM || "onboarding@resend.dev",
  createClient = (key) => new Resend(key)
} = {}) {
  async function sendEmail(customerEmail, subject, html) {
    if (
      typeof customerEmail !== "string" ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)
    ) {
      const error = new Error("A valid customer email is required.");
      error.status = 400;
      throw error;
    }

    const key = apiKey();
    if (!key) {
      const error = new Error("Email notifications are not configured yet.");
      error.status = 503;
      throw error;
    }

    try {
      const client = createClient(key);
      const result = await client.emails.send({
        from: sender(),
        to: customerEmail,
        subject,
        html
      });
      if (result.error) throw result.error;
      return { id: result.data?.id || null };
    } catch (error) {
      console.error("RESEND ERROR:", error);
      throw error;
    }
  }

  return {
    async sendReadyEmail(customerEmail, claimCode) {
      return sendEmail(
        customerEmail,
        "Your print order is ready",
        `<h1>Order ready for pickup</h1>
          <p>Your print order is ready.</p>
          <p>Your claim code is <strong>${escapeHtml(claimCode)}</strong>.</p>`
      );
    },

    async sendCompletedEmail(customerEmail, orderNumber, claimCode) {
      if (typeof orderNumber !== "string" || !orderNumber.trim()) {
        const error = new Error("A valid order number is required.");
        error.status = 400;
        throw error;
      }
      return sendEmail(
        customerEmail,
        "Your print order is completed",
        `<h1>Your order is completed</h1>
          <p>Order <strong>${escapeHtml(orderNumber)}</strong> is completed and ready for pickup.</p>
          <p>Your claim code is <strong>${escapeHtml(claimCode)}</strong>.</p>`
      );
    }
  };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
}

const emailService = createEmailService();
export const sendReadyEmail = emailService.sendReadyEmail;
export const sendCompletedEmail = emailService.sendCompletedEmail;
