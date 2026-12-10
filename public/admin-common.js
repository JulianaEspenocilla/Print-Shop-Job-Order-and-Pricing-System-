(() => {
  const token = () => localStorage.getItem("token");

  async function api(url, options = {}) {
    const headers = new Headers(options.headers || {});
    if (token()) headers.set("Authorization", `Bearer ${token()}`);
    if (options.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const response = await fetch(url, { ...options, headers });
    if (response.status === 204) return null;
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) {
        localStorage.removeItem("token");
        window.location.href = "/login.html";
      }
      throw new Error(payload.error || "The request could not be completed.");
    }
    return payload;
  }

  async function requireAdmin() {
    if (!token()) {
      window.location.href = "/login.html";
      return null;
    }
    const response = await api("/api/users/me");
    if (response.user.role !== "admin") {
      window.location.href = "/dashboard.html";
      return null;
    }
    document.querySelectorAll("[data-admin-name]").forEach((node) => {
      node.textContent = response.user.name;
    });
    return response.user;
  }

  function money(amount) {
    return new Intl.NumberFormat("en-PH", {
      style: "currency",
      currency: "PHP"
    }).format(Number(amount) || 0);
  }

  function logout() {
    localStorage.removeItem("token");
    localStorage.removeItem("userId");
    localStorage.removeItem("userRole");
    localStorage.removeItem("userName");
    window.location.href = "/login.html";
  }

  window.Admin = { api, requireAdmin, money, logout };
})();
