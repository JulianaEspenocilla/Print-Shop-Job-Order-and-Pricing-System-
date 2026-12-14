import db from "../db/database.js";
import { authenticateUser, registerCustomer } from "../services/authService.js";
import {
  deactivateManagedUser,
  createManagedStaff,
  getManagedUser,
  listManagedUsers,
  listManagedStaff,
  setCustomerActive,
  setStaffActive,
  updateAdminName
} from "../services/adminUserService.js";

export const registerUser = async (req, res) => {
  const user = await registerCustomer(db, req.body);
  return res.status(201).json({ message: "Account created successfully.", user });
};

export const loginUser = async (req, res) => {
  const session = await authenticateUser(db, req.body);
  return res.status(200).json({ message: "Login successful.", ...session });
};

export const getUsers = async (req, res) => {
  return res.status(200).json(await listManagedUsers(req.query));
};

export const getUserById = async (req, res) => {
  const user = await getManagedUser(req.params.id);
  if (!user) return res.status(404).json({ error: "User account was not found." });
  return res.status(200).json(user);
};

export const setUserStatus = async (req, res) => {
  const user = await setCustomerActive(req.params.id, req.body);
  if (!user) return res.status(404).json({ error: "Customer account was not found." });
  return res.status(200).json({ user });
};

export const deleteUser = async (req, res) => {
  const deactivated = await deactivateManagedUser(req.params.id, req.auth.userId);
  if (!deactivated) return res.status(404).json({ error: "User account was not found." });
  return res.status(204).end();
};

export const getStaffUsers = async (req, res) => {
  return res.status(200).json(await listManagedStaff(req.query));
};

export const postStaffUser = async (req, res) => {
  return res.status(201).json({ user: await createManagedStaff(req.body) });
};

export const setStaffUserStatus = async (req, res) => {
  const user = await setStaffActive(req.params.id, req.body);
  if (!user) return res.status(404).json({ error: "Staff account was not found." });
  return res.status(200).json({ user });
};
export const patchAdminName = async (req, res) => {
  try {
    const user = await updateAdminName(req.params.id, req.body);
    if (!user) {
      return res.status(404).json({ error: "Admin account was not found." });
    }
    return res.status(200).json({ message: "Admin name updated successfully.", user });
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message });
  }
};
export const updateAdminName = async (req, res) => {
  try {
    const targetUser = await getManagedUser(req.params.id);
    if (!targetUser) {
      return res.status(404).json({ error: "User account was not found." });
    }

    if (targetUser.role !== "admin") {
      return res.status(403).json({ error: "Only admin accounts can be updated here." });
    }

    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name) {
      return res.status(400).json({ error: "Name is required." });
    }

    // Palitan ito ng aktwal na service/query function na mag-a-update ng name sa users table
    const updatedUser = await updateManagedUserName(req.params.id, { name });
    return res.status(200).json({ user: updatedUser });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ error: error.message });
  }
};
