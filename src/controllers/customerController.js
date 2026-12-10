import {
  cancelCustomerOrder,
  createCustomerOrder,
  getCustomerAttachment,
  getCustomerDashboard,
  getCustomerOrderDetails,
  listCustomerOrders,
  saveCustomerAttachment
} from "../services/customerService.js";

export async function dashboard(req, res) {
  return res.status(200).json(await getCustomerDashboard(req.auth.userId));
}

export async function listOrders(req, res) {
  return res.status(200).json(await listCustomerOrders(req.auth.userId, req.query));
}

export async function cancelOrder(req, res) {
  const order = await cancelCustomerOrder(req.auth.userId, req.params.id);
  if (!order) return res.status(404).json({ error: "Job order was not found in your account." });
  return res.status(200).json({
    message: "Your pending job order has been cancelled.",
    order
  });
}

export async function orderDetails(req, res) {
  const result = await getCustomerOrderDetails(req.auth.userId, req.params.id);
  if (!result) return res.status(404).json({ error: "Job order was not found in your account." });
  return res.status(200).json(result);
}

export async function createOrder(req, res) {
  return res.status(201).json(await createCustomerOrder(req.auth.userId, req.body));
}

export async function uploadAttachment(req, res) {
  const encodedName = req.get("x-file-name") || "";
  let originalName;
  try {
    originalName = decodeURIComponent(encodedName);
  } catch {
    return res.status(400).json({ error: "File name header is invalid." });
  }
  const attachment = await saveCustomerAttachment(
    req.auth.userId,
    req.params.id,
    req.body,
    originalName,
    (req.get("content-type") || "").split(";")[0].trim().toLowerCase()
  );
  if (!attachment) return res.status(404).json({ error: "Job order was not found in your account." });
  return res.status(201).json({ attachment });
}

export async function downloadAttachment(req, res) {
  const attachment = await getCustomerAttachment(req.auth.userId, req.params.attachmentId);
  if (!attachment?.file_data) return res.status(404).json({ error: "Attachment was not found." });
  res.set({
    "Content-Type": attachment.mime_type,
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(attachment.original_name)}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store"
  });
  return res.status(200).send(attachment.file_data);
}
