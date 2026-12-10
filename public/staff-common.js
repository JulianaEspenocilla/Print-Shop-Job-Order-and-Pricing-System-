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
  async function requireStaff() {
    if (!token()) { location.href = "/login.html"; return null; }
    const { user } = await api("/api/users/me");
    if (user.role !== "staff") {
      location.href = user.role === "admin" ? "/admin-dashboard.html"
        : user.role === "customer" ? "/dashboard.html" : "/login.html";
      return null;
    }
    document.querySelectorAll("[data-staff-name]").forEach((node) => { node.textContent = user.name; });
    return user;
  }
  function logout() {
    ["token", "userId", "userRole", "userName"].forEach((key) => localStorage.removeItem(key));
    location.href = "/login.html";
  }
  window.Staff = { api, requireStaff, logout };
})();
