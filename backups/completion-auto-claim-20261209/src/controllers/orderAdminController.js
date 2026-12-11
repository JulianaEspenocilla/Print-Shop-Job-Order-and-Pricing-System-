import {
  changeOrderStatus,
  assignOrderToStaff,
  getAdminOrderAttachment,
  listAdminOrders,
  issueReadyClaimCodeAndNotify
} from "../services/orderAdminService.js";

export async function getOrders(req, res) {
  return res.status(200).json(await listAdminOrders(req.query));
}

export async function setOrderAssignment(req, res) {
  const staffId = req.body?.staffId === null ? null : req.body?.staffId;
  const order = await assignOrderToStaff(req.params.id, staffId);
  if (!order) return res.status(404).json({ error: "Job order was not found." });
  return res.status(200).json({ order });
}

export async function setOrderStatus(req, res) {
  const order = await changeOrderStatus(
    req.params.id,
    req.body?.status,
    req.auth.userId,
    req.body?.note ?? ""
  );
  if (!order) return res.status(404).json({ error: "Job order was not found." });
  return res.status(200).json({ order });
}

export async function sendReadyForPickupNotification(req, res) {
  const result = await issueReadyClaimCodeAndNotify(req.params.id, req.auth.userId);
  return res.status(200).json({ result });
}

export async function downloadOrderAttachment(req, res) {
  const attachment = await getAdminOrderAttachment(
    req.params.orderId,
    req.params.attachmentId
  );
  if (!attachment?.file_data) {
    return res.status(404).json({ error: "Attachment was not found for this job order." });
  }
  res.set({
    "Content-Type": attachment.mime_type,
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(attachment.original_name)}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store"
  });
  return res.status(200).send(attachment.file_data);
}
