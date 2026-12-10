import {
  getAssignedAttachment,
  getAssignedOrder,
  listAssignedOrders,
  markAssignedReadyForPickup,
  updateAssignedProduction
} from "../services/staffService.js";

export async function getAssignedOrders(req, res) {
  return res.status(200).json(await listAssignedOrders(req.auth.userId, req.query));
}

export async function getAssignedOrderDetails(req, res) {
  const order = await getAssignedOrder(req.auth.userId, req.params.id);
  if (!order) return res.status(404).json({ error: "Assigned job order was not found." });
  return res.status(200).json({ order });
}

export async function updateProduction(req, res) {
  const order = await updateAssignedProduction(req.auth.userId, req.params.id, req.body);
  if (!order) return res.status(404).json({ error: "Assigned job order was not found." });
  return res.status(200).json({ order });
}

export async function markReadyForPickup(req, res) {
  const order = await markAssignedReadyForPickup(req.auth.userId, req.params.id);
  if (!order) return res.status(404).json({ error: "Assigned job order was not found." });
  return res.status(200).json({ order });
}

export async function downloadAssignedAttachment(req, res) {
  const attachment = await getAssignedAttachment(
    req.auth.userId,
    req.params.orderId,
    req.params.attachmentId
  );
  if (!attachment?.file_data) {
    return res.status(404).json({ error: "Attachment was not found for this assigned job order." });
  }
  res.set({
    "Content-Type": attachment.mime_type,
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(attachment.original_name)}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store"
  });
  return res.status(200).send(attachment.file_data);
}
