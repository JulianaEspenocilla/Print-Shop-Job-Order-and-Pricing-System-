import {
  archiveService,
  createPricingRule,
  createService,
  deletePricingRule,
  getAdminDashboard,
  getService,
  listPricingRules,
  listServices,
  updatePricingRule,
  updateService
} from "../services/catalogService.js";
import { calculateEstimate } from "../services/customerService.js";

export async function getServices(req, res) {
  return res.status(200).json({ services: await listServices() });
}

export async function getManagedServices(req, res) {
  return res.status(200).json({ services: await listServices({ includeUnavailable: true }) });
}

export async function getServiceById(req, res) {
  const service = await getService(Number(req.params.id));
  if (!service) return res.status(404).json({ error: "Service was not found." });
  return res.status(200).json({ service });
}

export async function postService(req, res) {
  const service = await createService(req.body);
  return res.status(201).json({ service });
}

export async function putService(req, res) {
  const service = await updateService(Number(req.params.id), req.body);
  if (!service) return res.status(404).json({ error: "Service was not found." });
  return res.status(200).json({ service });
}

export async function deleteService(req, res) {
  const archived = await archiveService(Number(req.params.id));
  if (!archived) return res.status(404).json({ error: "Service was not found." });
  return res.status(204).end();
}

export async function getPricing(req, res) {
  return res.status(200).json({ pricingRules: await listPricingRules() });
}

export async function postEstimate(req, res) {
  return res.status(200).json({ estimate: await calculateEstimate(req.body) });
}

export async function getManagedPricing(req, res) {
  return res.status(200).json({ pricingRules: await listPricingRules({ includeInactive: true }) });
}

export async function postPricing(req, res) {
  const pricingRule = await createPricingRule(req.body);
  return res.status(201).json({ pricingRule });
}

export async function putPricing(req, res) {
  const pricingRule = await updatePricingRule(Number(req.params.id), req.body);
  if (!pricingRule) return res.status(404).json({ error: "Pricing rule was not found." });
  return res.status(200).json({ pricingRule });
}

export async function removePricing(req, res) {
  const removed = await deletePricingRule(Number(req.params.id));
  if (!removed) return res.status(404).json({ error: "Pricing rule was not found." });
  return res.status(204).end();
}

export async function adminDashboard(req, res) {
  return res.status(200).json(await getAdminDashboard());
}
