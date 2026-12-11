import { Resend } from "resend";

export function createEmailService({
  apiKey = () => process.env.RESEND_API_KEY,
  sender = () => process.env.EMAIL_FROM || "onboarding@resend.dev",
  createClient = (key) => new Resend(key)
} = {}) {
  return {
    async sendReadyEmail(customerEmail, claimCode) {
     if (
    typeof customerEmail !== "string" ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)
) {

    const error =
        new Error(
            "A valid customer email is required."
        );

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
          subject: "Your print order is ready",
          html: `<h1>Order ready for pickup</h1>
            <p>Your print order is ready.</p>
            <p>Your claim code is <strong>${escapeHtml(claimCode)}</strong>.</p>`
        });
        if (result.error) throw result.error;
        return { id: result.data?.id || null };
      } catch (error) {

    console.error(
        "RESEND ERROR:",
        error
    );

    throw error;

}
    }
  };
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
}

const emailService = createEmailService();
export const sendReadyEmail = emailService.sendReadyEmail;
