import { randomBytes } from "node:crypto";
import db from "../db/database.js";

function validCount(value, field, maximum) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    const error = new Error(`${field} must be a whole number from 1 to ${maximum}.`);
    error.status = 400;
    throw error;
  }
}

export const createJobOrder = (req, res, next) => {
  const {
    file_name = null,
    paper_size = "A4",
    color_mode = "BlackWhite",
    pages,
    copies,
    binding_type = "None"
  } = req.body || {};

  try {
    validCount(pages, "Pages", 5000);
    validCount(copies, "Copies", 10000);
    if (typeof file_name === "string" && file_name.length > 255) {
      const error = new Error("File name must be 255 characters or fewer.");
      error.status = 400;
      throw error;
    }
    if (!["A4", "A3", "Letter", "Legal"].includes(paper_size)) {
      const error = new Error("Choose a supported paper size.");
      error.status = 400;
      throw error;
    }
    if (!["Color", "BlackWhite"].includes(color_mode)) {
      const error = new Error("Choose Color or BlackWhite printing.");
      error.status = 400;
      throw error;
    }
    if (!["None", "Softbound", "Hardbound"].includes(binding_type)) {
      const error = new Error("Choose a supported binding option.");
      error.status = 400;
      throw error;
    }
  } catch (error) {
    return next(error);
  }

  // These starter estimates will be replaced by administrator-configured rules
  // in the customer pricing/order phase. The browser cannot submit a total.
  const pageRate = color_mode === "Color" ? 5 : 2;
  const bindingFee = binding_type === "Softbound" ? 50 : binding_type === "Hardbound" ? 100 : 0;
  const totalPrice = (pages * copies * pageRate) + bindingFee;
  const orderNumber = `PS-${Date.now()}-${randomBytes(2).toString("hex").toUpperCase()}`;

  db.run(
    `INSERT INTO job_orders
      (order_number, customer_id, file_name, paper_size, color_mode, pages,
       copies, binding_type, subtotal, total_price)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [orderNumber, req.auth.userId, file_name, paper_size, color_mode,
      pages, copies, binding_type, totalPrice, totalPrice],
    function onInsert(error, result) {
      if (error) return next(error);
      const orderId = result.rows[0].id;
      db.run(
        `INSERT INTO order_status_history (job_order_id, new_status, changed_by, note)
         VALUES ($1, 'Pending', $2, 'Order submitted') RETURNING id`,
        [orderId, req.auth.userId],
        (historyError) => {
          if (historyError) return next(historyError);
          return res.status(201).json({
            message: "Job order created.",
            orderId,
            orderNumber,
            status: "Pending",
            totalPrice
          });
        }
      );
    }
  );
};

export const getOrderById = (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: "Order ID must be a positive integer." });
  }
  db.get(
    `SELECT job_orders.*,
            CASE WHEN job_orders.status IN ('Processing','Printing','Quality Checking')
              THEN 'In Progress' ELSE job_orders.status END AS current_status,
            users.name AS customer_name, users.email AS customer_email,
            services.name AS service_name
     FROM job_orders
     JOIN users ON users.id = job_orders.customer_id
     LEFT JOIN services ON services.id = job_orders.service_id
     WHERE job_orders.id = $1`,
    [id],
    (error, order) => {
      if (error) return next(error);
      if (!order) return res.status(404).json({ error: "Job order was not found." });
      order.status = order.current_status;
      delete order.current_status;
      return res.status(200).json({ order });
    }
  );
};

export const getDashboardStats = (req, res, next) => {
  let where = "";
  const params = [];
  if (req.auth.role === "customer") {
    where = "WHERE customer_id = $1";
    params.push(req.auth.userId);
  }
  db.all(`SELECT status, payment_status, total_price FROM job_orders ${where}`, params, (error, rows) => {
    if (error) return next(error);
    const normalizeStatus = (status) =>
      ["Processing", "Printing", "Quality Checking"].includes(status) ? "In Progress" : status;
    const count = (status) => rows.filter((order) => normalizeStatus(order.status) === status).length;
    const revenue = rows
      .filter((order) => order.payment_status === "Paid")
      .reduce((sum, order) => sum + Number(order.total_price || 0), 0);
    return res.status(200).json({
      totalOrders: rows.length,
      pendingOrders: count("Pending") + count("Approved"),
      processingOrders: count("In Progress"),
      readyOrders: count("Ready for Pickup"),
      completedOrders: count("Completed"),
      cancelledOrders: count("Cancelled"),
      revenue
    });
  });
};
