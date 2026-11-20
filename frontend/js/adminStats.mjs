export const ADMIN_STAT_FIELDS = Object.freeze({
    statTotalItems: "total_items",
    statLostItems: "lost_items",
    statFoundItems: "found_items",
    statClaimedItems: "claimed_items",
    statResolvedItems: "resolved_items",
    statPendingClaims: "pending_claims"
});

export function renderAdminStats(document, stats) {
    for (const [elementId, field] of Object.entries(ADMIN_STAT_FIELDS)) {
        const value = stats?.[field];
        if (!Number.isInteger(value) || value < 0) {
            throw new Error(`Invalid statistics value for ${field}`);
        }
        const element = document.getElementById(elementId);
        if (!element) throw new Error(`Missing dashboard counter: ${elementId}`);
        element.textContent = String(value);
    }

    const errorElement = document.getElementById("statsError");
    if (errorElement) {
        errorElement.hidden = true;
        errorElement.textContent = "";
    }
}

export function renderAdminStatsError(document, message) {
    for (const elementId of Object.keys(ADMIN_STAT_FIELDS)) {
        const element = document.getElementById(elementId);
        if (element) element.textContent = "!";
    }
    const errorElement = document.getElementById("statsError");
    if (errorElement) {
        errorElement.textContent = message;
        errorElement.hidden = false;
    }
}

export async function loadAdminStats(apiClient, document, onSessionExpired = () => {}) {
    try {
        const stats = await apiClient.getAdminStats();
        renderAdminStats(document, stats);
        return true;
    } catch (error) {
        if (error.status === 401) {
            onSessionExpired();
            return false;
        }

        const message = error.status === 404
            ? "Dashboard statistics are unavailable because this API server does not expose the statistics route. Restart the backend from the project directory, then refresh this page."
            : error.status === 403
                ? "Your account does not have administrator access to dashboard statistics."
                : "Dashboard statistics could not be loaded. Check the backend connection, then refresh this page.";
        renderAdminStatsError(document, message);
        return false;
    }
}
