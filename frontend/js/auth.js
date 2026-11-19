// Authentication helper module
export const auth = {
    getToken() {
        return localStorage.getItem("auth_token");
    },

    getUser() {
        try {
            return JSON.parse(localStorage.getItem("user_info")) || null;
        } catch {
            return null;
        }
    },

    setSession(token, user) {
        localStorage.setItem("auth_token", token);
        localStorage.setItem("user_info", JSON.stringify(user));
    },

    clearSession() {
        localStorage.removeItem("auth_token");
        localStorage.removeItem("user_info");
    },

    isAuthenticated() {
        return !!this.getToken();
    },

    isAdmin() {
        const user = this.getUser();
        return user && user.role === "admin";
    },

    logout() {
        this.clearSession();
        window.location.href = "login.html";
    },

    requireAdmin() {
        if (!this.isAdmin()) {
            alert("Administrator privileges are required to access this dashboard.");
            window.location.href = "login.html";
        }
    },

    updateNavAuth() {
        const navAuthContainer = document.getElementById("navAuthContainer");
        if (!navAuthContainer) return;

        const user = this.getUser();
        if (user) {
            navAuthContainer.innerHTML = `
                <div style="display: flex; align-items: center; gap: 0.75rem;">
                    <span style="font-size: 0.875rem; color: var(--text-secondary);">
                        👋 <strong>${user.full_name || user.email}</strong>
                        ${user.role === 'admin' ? '<span style="font-size:0.7rem; background: var(--primary); color:#fff; padding: 2px 6px; border-radius: 4px; margin-left: 4px;">ADMIN</span>' : ''}
                    </span>
                    ${user.role === 'admin' ? '<a href="admin.html" class="btn btn-outline btn-sm">Admin Panel</a>' : ''}
                    <button id="logoutBtn" class="btn btn-outline btn-sm">Logout</button>
                </div>
            `;
            const logoutBtn = document.getElementById("logoutBtn");
            if (logoutBtn) {
                logoutBtn.addEventListener("click", () => this.logout());
            }
        } else {
            navAuthContainer.innerHTML = `
                <a href="login.html" class="btn btn-primary btn-sm">Sign In / Register</a>
            `;
        }
    }
};

window.auth = auth;
