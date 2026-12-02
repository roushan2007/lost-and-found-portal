import { api } from "./api.js";

let currentUser = null;
let initialized = false;

function escapeHtml(value) {
    const element = document.createElement("div");
    element.textContent = value == null ? "" : String(value);
    return element.innerHTML;
}

export const auth = {
    async initialize() {
        if (initialized) return currentUser;
        try {
            const result = await api.getCurrentUser();
            currentUser = result.user;
            api.setCsrfToken(result.csrf_token);
        } catch {
            currentUser = null;
            api.setCsrfToken(null);
        }
        initialized = true;
        return currentUser;
    },

    setSession(user, csrfToken) {
        currentUser = user;
        api.setCsrfToken(csrfToken);
        initialized = true;
    },

    clearSession() {
        currentUser = null;
        api.setCsrfToken(null);
        initialized = false;
    },

    getUser() {
        return currentUser;
    },

    isAuthenticated() {
        return Boolean(currentUser);
    },

    isAdmin() {
        return currentUser?.role === "admin";
    },

    async logout() {
        try {
            await api.logout();
        } finally {
            this.clearSession();
            window.location.href = "login.html";
        }
    },

    async requireAdmin() {
        await this.initialize();
        if (!this.isAuthenticated()) {
            window.location.href = "login.html?reason=session-expired";
            return false;
        }
        if (!this.isAdmin()) {
            window.location.href = "login.html?reason=admin-required";
            return false;
        }
        return true;
    },

    updateNavAuth() {
        const navAuthContainer = document.getElementById("navAuthContainer");
        if (!navAuthContainer) return;

        const user = currentUser;
        if (user) {
            navAuthContainer.innerHTML = `
                <div class="nav-user">
                    <span class="nav-user-name">
                        <strong>${escapeHtml(user.full_name || user.email)}</strong>
                        ${user.role === "admin" ? '<span class="nav-role-badge">Admin</span>' : ""}
                    </span>
                    ${user.role === "user" ? '<button id="myClaimsBtn" class="btn btn-outline btn-sm" type="button">My Claims</button>' : ""}
                    ${user.role === "admin" ? '<a href="admin.html" class="btn btn-outline btn-sm">Admin</a>' : ""}
                    <button id="logoutBtn" class="btn btn-outline btn-sm">Logout</button>
                </div>
            `;
            document.getElementById("logoutBtn")?.addEventListener("click", () => this.logout());
        } else {
            navAuthContainer.innerHTML = '<a href="login.html" class="btn btn-primary btn-sm">Sign in</a>';
        }
    }
};
