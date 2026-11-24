// Central API Client Configuration
// Set window.API_BASE_URL before loading this module when the API is hosted
// separately, for example: https://api.example.edu/api
const API_BASE_URL = (window.API_BASE_URL || (
    window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
        ? `${window.location.protocol}//${window.location.hostname}:8000/api`
        : "/api"
)).replace(/\/$/, "");
let csrfToken = null;

function setCsrfToken(token) {
    csrfToken = token || null;
}

async function request(endpoint, options = {}) {
    const headers = {
        ...(options.headers || {})
    };
    const method = (options.method || "GET").toUpperCase();

    if (!(options.body instanceof FormData)) {
        headers["Content-Type"] = "application/json";
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(method) && csrfToken) {
        headers["X-CSRF-Token"] = csrfToken;
    }

    const config = {
        ...options,
        credentials: "include",
        headers
    };

    try {
        const response = await fetch(`${API_BASE_URL}${endpoint}`, config);
        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
            const errorMsg = data.detail || data.message || `HTTP error ${response.status}`;
            const error = new Error(errorMsg);
            error.status = response.status;
            throw error;
        }

        return data;
    } catch (error) {
        console.error(`API Error [${endpoint}]:`, error);
        throw error;
    }
}

export const api = {
    setCsrfToken,

    async register(fullName, email, password) {
        return request("/auth/register", {
            method: "POST",
            body: JSON.stringify({ full_name: fullName, email, password })
        });
    },

    async login(email, password) {
        return request("/auth/login", {
            method: "POST",
            body: JSON.stringify({ email, password })
        });
    },

    async getCurrentUser() {
        return request("/auth/me");
    },

    async logout() {
        return request("/auth/logout", { method: "POST" });
    },

    getImageUrl(imageUrl) {
        if (!imageUrl) return null;
        return new URL(imageUrl, `${API_BASE_URL}/`).href;
    },
    // Health Check
    async checkHealth() {
        return request("/health");
    },

    // Items
    async getItems(filters = {}) {
        const params = new URLSearchParams();
        if (filters.status && filters.status !== "all") {
            params.append("status", Array.isArray(filters.status) ? filters.status.join(",") : filters.status);
        }
        if (filters.category && filters.category !== "all") params.append("category", filters.category);
        if (filters.location && filters.location !== "all") params.append("location", filters.location);
        if (filters.search) params.append("search", filters.search);

        const query = params.toString() ? `?${params.toString()}` : "";
        return request(`/items/${query}`);
    },

    async getItem(id) {
        return request(`/items/${id}`);
    },

    async getMyItems() {
        return request("/items/mine");
    },

    async createItem(itemData) {
        return request("/items/", {
            method: "POST",
            body: JSON.stringify(itemData)
        });
    },

    async uploadImage(file) {
        const formData = new FormData();
        formData.append("file", file);
        return request("/items/upload", {
            method: "POST",
            body: formData
        });
    },

    // AI Semantic Matching
    async getItemMatches(itemId, minScore = null) {
        const query = minScore == null ? "" : `?min_score=${encodeURIComponent(minScore)}`;
        return request(`/matches/${itemId}${query}`);
    },

    async getGlobalMatches(minScore = null, limit = 20) {
        const params = new URLSearchParams({ limit: String(limit) });
        if (minScore != null) params.set("min_score", String(minScore));
        return request(`/matches/?${params}`);
    },

    // Claims
    async submitClaim(claimData) {
        return request("/claims/", {
            method: "POST",
            body: JSON.stringify(claimData)
        });
    },

    async getItemClaims(itemId) {
        return request(`/items/${itemId}/claims`);
    },

    async getMyClaims() {
        return request("/claims/mine");
    },

    async getAllClaims(filters = {}) {
        const params = new URLSearchParams();
        if (filters.status) params.set("status", filters.status);
        if (filters.item_id) params.set("item_id", filters.item_id);
        const query = params.toString() ? `?${params}` : "";
        return request(`/claims/${query}`);
    },

    async updateClaimStatus(claimId, status) {
        return request(`/claims/${claimId}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status })
        });
    },

    async getAdminStats() {
        return request("/admin/stats");
    },

    async deleteResolvedCase(itemId) {
        return request(`/admin/items/${itemId}`, { method: "DELETE" });
    },

    async updateItem(itemId, itemData) {
        return request(`/items/${itemId}`, {
            method: "PATCH",
            body: JSON.stringify(itemData)
        });
    },

    // Search helper for Chat Assistant
    async searchItems(query) {
        if (!query) return [];
        return request(`/items/?search=${encodeURIComponent(query)}`);
    }
};

window.api = api;
