import {
  confirmAdminPayment,
  getAdminReport,
  getSystemSettings,
  listAdminPayments,
  updateSystemSettings
} from "../services/adminManagementService.js";

export async function getPayments(req, res) {
  return res.status(200).json(await listAdminPayments(req.query));
}

export async function confirmPayment(req, res) {
  const payment = await confirmAdminPayment(req.params.id, req.body?.referenceNo);
  if (!payment) return res.status(404).json({ error: "Payment record was not found." });
  return res.status(200).json({ payment });
}

export async function getReport(req, res) {
  return res.status(200).json(await getAdminReport(req.query));
}

export async function getSettings(req, res) {
  return res.status(200).json({ settings: await getSystemSettings() });
}

export async function putSettings(req, res) {
  const settings = await updateSystemSettings(req.body);
  return res.status(200).json({ settings });
}
