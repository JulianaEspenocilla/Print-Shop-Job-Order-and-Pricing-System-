(() => {
  const token = () => localStorage.getItem("token");

  async function api(url, options = {}) {
    const headers = new Headers(options.headers || {});
    if (token()) headers.set("Authorization", `Bearer ${token()}`);
    if (options.body && typeof options.body === "string" && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const response = await fetch(url, { ...options, headers });
    const data = response.status === 204 ? null : await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) {
        localStorage.removeItem("token");
        location.href = "/login.html";
      }
      throw new Error(data?.error || "The request could not be completed.");
    }
    return data;
  }

  async function requireCustomer() {
    if (!token()) { location.href = "/login.html"; return null; }
    const { user } = await api("/api/users/me");
    if (user.role !== "customer") {
      location.href = user.role === "admin" ? "/admin-dashboard.html"
        : user.role === "staff" ? "/staff-dashboard.html" : "/login.html";
      return null;
    }
    document.querySelectorAll("[data-customer-name]").forEach((node) => { node.textContent = user.name; });
    return user;
  }

  function money(value) {
    return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(Number(value) || 0);
  }

  function logout() {
    ["token", "userId", "userRole", "userName"].forEach((key) => localStorage.removeItem(key));
    location.href = "/login.html";
  }

  window.Customer = { api, requireCustomer, money, logout };
})();
