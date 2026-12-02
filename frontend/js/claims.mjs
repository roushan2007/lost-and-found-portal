const CLAIM_STATUS = Object.freeze({
    pending: { label: "Pending review", badge: "badge-claimed" },
    approved: { label: "Approved", badge: "badge-found" },
    rejected: { label: "Rejected", badge: "badge-lost" }
});

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function submittedDate(value) {
    if (!value) return "Date unavailable";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString();
}

export function renderStudentClaims(container, claims) {
    if (!container || !Array.isArray(claims)) {
        throw new TypeError("A claims container and claims array are required");
    }

    if (claims.length === 0) {
        container.innerHTML = '<div class="match-card claim-status-card"><p>You have not submitted any claims yet.</p></div>';
        return;
    }

    container.innerHTML = claims.map(claim => {
        const status = CLAIM_STATUS[claim.status] || { label: "Status unavailable", badge: "badge-resolved" };
        const title = claim.item_title || (Number.isSafeInteger(claim.item_id) ? `Item #${claim.item_id}` : "Reported item");
        return `
            <article class="match-card claim-status-card">
                <div class="match-header">
                    <div>
                        <h3 class="claim-status-title">${escapeHtml(title)}</h3>
                        <p class="claim-status-meta">Claim #${escapeHtml(claim.id)} · Submitted ${escapeHtml(submittedDate(claim.created_at))}</p>
                    </div>
                    <span class="badge-status ${status.badge} claim-status-badge">${escapeHtml(status.label)}</span>
                </div>
            </article>
        `;
    }).join("");
}

export function renderStudentClaimsError(container) {
    if (!container) throw new TypeError("A claims container is required");
    container.innerHTML = '<div class="match-card claim-status-card" role="alert"><p>Claim statuses could not be loaded. Please try again.</p></div>';
}
