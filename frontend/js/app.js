import { api } from "./api.js";
import { auth } from "./auth.js";

// Global Filter State
let currentFilter = {
    status: "all",
    category: "all",
    location: "",
    search: ""
};

let currentView = "items"; // "items" or "ai-matches"
let loadedItemsCache = {};

// Theme Management
function initTheme() {
    const savedTheme = localStorage.getItem("app_theme") || "light";
    document.documentElement.setAttribute("data-theme", savedTheme);
    updateThemeIcon(savedTheme);

    const themeToggleBtn = document.getElementById("themeToggle");
    if (themeToggleBtn) {
        themeToggleBtn.addEventListener("click", () => {
            const currentTheme = document.documentElement.getAttribute("data-theme");
            const nextTheme = currentTheme === "dark" ? "light" : "dark";
            document.documentElement.setAttribute("data-theme", nextTheme);
            localStorage.setItem("app_theme", nextTheme);
            updateThemeIcon(nextTheme);
        });
    }
}

function updateThemeIcon(theme) {
    const iconSpan = document.getElementById("themeIcon");
    if (iconSpan) {
        iconSpan.textContent = theme === "dark" ? "☀️" : "🌙";
    }
}

// Toast Notifications
export function showToast(message, type = "success") {
    let container = document.getElementById("toastContainer");
    if (!container) {
        container = document.createElement("div");
        container.id = "toastContainer";
        container.className = "toast-container";
        document.body.appendChild(container);
    }

    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.innerHTML = `
        <span>${type === "success" ? "✅" : "⚠️"}</span>
        <div>${escapeHtml(message)}</div>
    `;

    container.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = "0";
        setTimeout(() => toast.remove(), 250);
    }, 4000);
}

function escapeHtml(str) {
    if (!str) return "";
    const div = document.createElement("div");
    div.textContent = String(str);
    return div.innerHTML;
}

// Modal Helpers
function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.add("active");
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.remove("active");
}

// -------------------------------------------------------------
// 1. BROWSE ITEMS LOGIC
// -------------------------------------------------------------
async function loadItems() {
    const grid = document.getElementById("itemsGrid");
    if (!grid) return;

    grid.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 3rem; color: var(--text-muted);">
            <div style="font-size: 2rem; margin-bottom: 0.5rem;">⏳</div>
            Loading campus reports from database...
        </div>
    `;

    try {
        const items = await api.getItems(currentFilter);
        loadedItemsCache = {};

        if (!items || items.length === 0) {
            grid.innerHTML = `
                <div style="grid-column: 1 / -1; text-align: center; padding: 4rem 1rem;">
                    <div style="font-size: 3rem; margin-bottom: 1rem;">🔍</div>
                    <h3 style="margin-bottom: 0.5rem; font-size: 1.25rem;">No items match your criteria</h3>
                    <p style="color: var(--text-muted); font-size: 0.95rem;">Try clearing your filters or report a new lost or found item.</p>
                </div>
            `;
            return;
        }

        grid.innerHTML = items.map(item => {
            loadedItemsCache[item.id] = item;
            const isLost = item.status === "lost";
            const badgeClass = item.status === "resolved"
                ? "badge-resolved"
                : item.status === "claimed"
                    ? "badge-claimed"
                    : isLost
                        ? "badge-lost"
                        : "badge-found";

            const imageUrl = api.getImageUrl(item.image_url);

            return `
                <div class="item-card" data-id="${item.id}">
                    <div class="item-image">
                        ${imageUrl
                            ? `<img src="${imageUrl}" alt="${escapeHtml(item.title)}" onerror="this.parentElement.innerHTML='<div class=\\'item-image-placeholder\\'>📦</div>'">`
                            : `<div class="item-image-placeholder">${isLost ? "❓" : "🎁"}</div>`}
                        <span class="badge-status ${badgeClass}">${escapeHtml(item.status)}</span>
                    </div>
                    <div class="item-body">
                        <div class="item-category">${escapeHtml(item.category)}</div>
                        <h3 class="item-title">${escapeHtml(item.title)}</h3>
                        <p class="item-desc">${escapeHtml(item.description)}</p>
                        <div class="item-meta">
                            <div>📍 <strong>Location:</strong> ${escapeHtml(item.location)}</div>
                            ${item.date_event ? `<div>🗓️ <strong>Date:</strong> ${escapeHtml(item.date_event)}</div>` : ""}
                            ${item.contact_info ? `<div>📞 <strong>Contact:</strong> ${escapeHtml(item.contact_info)}</div>` : ""}
                        </div>
                        <div class="item-actions">
                            <button class="btn btn-outline btn-sm btn-details" data-id="${item.id}" style="flex:1;">
                                Details
                            </button>
                            <button class="btn btn-outline btn-sm btn-match" data-id="${item.id}" style="flex:1;">
                                ⚡ AI Match
                            </button>
                            <button class="btn btn-primary btn-sm btn-claim" data-id="${item.id}" data-title="${escapeHtml(item.title)}" style="flex:1;">
                                Claim
                            </button>
                        </div>
                    </div>
                </div>
            `;
        }).join("");

        attachCardEventListeners();
    } catch (err) {
        grid.innerHTML = `
            <div style="grid-column: 1 / -1; text-align: center; padding: 3rem; color: var(--danger); background: var(--danger-light); border-radius: var(--radius-lg);">
                <div style="font-size: 2rem; margin-bottom: 0.5rem;">⚠️</div>
                <strong>Unable to connect to backend API</strong>
                <p style="font-size: 0.9rem; margin-top: 0.5rem; color: var(--text-secondary);">
                    Ensure FastAPI is running on <code>http://127.0.0.1:8000</code>.
                </p>
            </div>
        `;
    }
}

function attachCardEventListeners() {
    // Details button
    document.querySelectorAll(".btn-details").forEach(btn => {
        btn.addEventListener("click", () => {
            const id = btn.getAttribute("data-id");
            openDetailsModal(loadedItemsCache[id]);
        });
    });

    // Single item AI match button
    document.querySelectorAll(".btn-match").forEach(btn => {
        btn.addEventListener("click", () => {
            const id = btn.getAttribute("data-id");
            openSingleMatchModal(id);
        });
    });

    // Claim button
    document.querySelectorAll(".btn-claim").forEach(btn => {
        btn.addEventListener("click", () => {
            const id = btn.getAttribute("data-id");
            const title = btn.getAttribute("data-title");
            openClaimModal(id, title);
        });
    });
}

// -------------------------------------------------------------
// 2. ITEM DETAILS MODAL
// -------------------------------------------------------------
function openDetailsModal(item) {
    if (!item) return;
    const content = document.getElementById("detailsContent");
    if (!content) return;

    const imageUrl = api.getImageUrl(item.image_url);

    content.innerHTML = `
        <div style="margin-bottom: 1.25rem;">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; margin-bottom: 0.5rem;">
                <h2 style="font-size: 1.4rem; font-weight: 800;">${escapeHtml(item.title)}</h2>
                <span class="badge-status badge-${item.status}" style="position: static;">${escapeHtml(item.status)}</span>
            </div>
            <div style="color: var(--primary); font-weight: 700; font-size: 0.85rem; text-transform: uppercase;">
                ${escapeHtml(item.category)}
            </div>
        </div>

        ${imageUrl ? `
            <div style="width: 100%; height: 220px; border-radius: var(--radius-md); overflow: hidden; margin-bottom: 1.25rem; background: var(--border-color);">
                <img src="${imageUrl}" style="width: 100%; height: 100%; object-fit: cover;">
            </div>
        ` : ""}

        <div style="margin-bottom: 1.25rem;">
            <h4 style="font-size: 0.85rem; text-transform: uppercase; color: var(--text-muted); margin-bottom: 0.35rem;">Description</h4>
            <p style="font-size: 0.95rem; color: var(--text-secondary); line-height: 1.6;">${escapeHtml(item.description)}</p>
        </div>

        <div style="background: var(--primary-light); padding: 1rem; border-radius: var(--radius-md); margin-bottom: 1.5rem; display: flex; flex-direction: column; gap: 0.4rem; font-size: 0.9rem;">
            <div>📍 <strong>Location:</strong> ${escapeHtml(item.location)}</div>
            ${item.date_event ? `<div>🗓️ <strong>Date Event:</strong> ${escapeHtml(item.date_event)}</div>` : ""}
            ${item.contact_info ? `<div>📞 <strong>Contact:</strong> ${escapeHtml(item.contact_info)}</div>` : ""}
            <div>📋 <strong>Active Claims:</strong> ${item.claims_count || 0}</div>
        </div>

        <div style="display: flex; gap: 0.75rem; justify-content: flex-end;">
            <button type="button" class="btn btn-outline modal-cancel">Close</button>
            <button type="button" class="btn btn-outline" id="modalDetailsMatchBtn" data-id="${item.id}">⚡ Find AI Match</button>
            <button type="button" class="btn btn-primary" id="modalDetailsClaimBtn" data-id="${item.id}" data-title="${escapeHtml(item.title)}">Claim This Item</button>
        </div>
    `;

    document.getElementById("modalDetailsMatchBtn").addEventListener("click", () => {
        closeModal("detailsModal");
        openSingleMatchModal(item.id);
    });

    document.getElementById("modalDetailsClaimBtn").addEventListener("click", () => {
        closeModal("detailsModal");
        openClaimModal(item.id, item.title);
    });

    openModal("detailsModal");
}

// -------------------------------------------------------------
// 3. AI MATCHING (SINGLE ITEM & GLOBAL)
// -------------------------------------------------------------
async function openSingleMatchModal(itemId) {
    const container = document.getElementById("matchResultsContainer");
    if (!container) return;

    container.innerHTML = `
        <div style="text-align: center; padding: 2.5rem; color: var(--text-muted);">
            <div style="font-size: 2rem; margin-bottom: 0.5rem;">🤖</div>
            Computing semantic embeddings with all-MiniLM-L6-v2...
        </div>
    `;
    openModal("matchModal");

    try {
        const data = await api.getItemMatches(itemId);
        const { target_item_title, target_item_status, matches } = data;

        if (!matches || matches.length === 0) {
            container.innerHTML = `
                <div style="text-align: center; padding: 2.5rem 1rem;">
                    <div style="font-size: 2.5rem; margin-bottom: 0.75rem;">🔍</div>
                    <h3 style="font-size: 1.15rem; margin-bottom: 0.5rem;">No sufficiently strong matches found</h3>
                    <p style="color: var(--text-muted); font-size: 0.9rem;">
                        Target: <strong>${escapeHtml(target_item_title)}</strong> (${target_item_status}).
                    </p>
                </div>
            `;
            return;
        }

        container.innerHTML = `
            <div style="margin-bottom: 1rem; padding: 0.85rem; background: var(--primary-light); border-radius: var(--radius-md); font-size: 0.9rem;">
                Comparing <strong>${escapeHtml(target_item_title)}</strong> against opposite reports in SQLite.
            </div>
            <div style="display: flex; flex-direction: column; gap: 0.85rem;">
                ${matches.map(m => renderMatchCard(m, target_item_status)).join("")}
            </div>
        `;

        attachMatchCardActionListeners();
    } catch (err) {
        container.innerHTML = `
            <div style="color: var(--danger); text-align: center; padding: 2rem;">
                Failed to compute AI matches: ${escapeHtml(err.message)}
            </div>
        `;
    }
}

async function loadGlobalMatches() {
    const list = document.getElementById("globalMatchesList");
    if (!list) return;

    list.innerHTML = `
        <div style="text-align: center; padding: 3rem; color: var(--text-muted);">
            <div style="font-size: 2.5rem; margin-bottom: 0.5rem;">⚡</div>
            Evaluating all campus lost/found pairs with Sentence Transformers...
        </div>
    `;

    try {
        const data = await api.getGlobalMatches(null, 25);
        const { total_pairs_evaluated, matches_count, matches } = data;

        if (!matches || matches.length === 0) {
            list.innerHTML = `
                <div style="text-align: center; padding: 3rem; background: var(--bg-card); border-radius: var(--radius-lg); border: 1px solid var(--border-color);">
                    <div style="font-size: 2.5rem; margin-bottom: 0.75rem;">✨</div>
                    <h3>No pairs met the configured match thresholds</h3>
                    <p style="color: var(--text-muted); font-size: 0.9rem; margin-top: 0.25rem;">
                        Total evaluated pairs: ${total_pairs_evaluated}
                    </p>
                </div>
            `;
            return;
        }

        list.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; color: var(--text-secondary); font-size: 0.9rem; padding: 0 0.5rem;">
                <span>Evaluated <strong>${total_pairs_evaluated}</strong> lost/found combinations</span>
                <span>Found <strong>${matches_count}</strong> candidate pairs for human review</span>
            </div>
            ${matches.map(m => renderMatchCard(m, "lost")).join("")}
        `;

        attachMatchCardActionListeners();
    } catch (err) {
        list.innerHTML = `
            <div style="color: var(--danger); text-align: center; padding: 3rem; background: var(--danger-light); border-radius: var(--radius-lg);">
                Error calculating global matches: ${escapeHtml(err.message)}
            </div>
        `;
    }
}

function renderMatchCard(m, currentContextStatus = "lost") {
    const candidateId = currentContextStatus === "lost" ? m.found_item_id : m.lost_item_id;
    const candidateTitle = currentContextStatus === "lost" ? m.found_item_title : m.lost_item_title;
    const candidateLocation = currentContextStatus === "lost" ? m.found_item_location : m.lost_item_location;

    return `
        <div class="match-card">
            <div class="match-header">
                <div>
                    <span style="font-size: 0.75rem; text-transform: uppercase; color: var(--text-muted); font-weight: 700;">
                        ${currentContextStatus === "lost" ? "Found Match" : "Lost Match"}
                    </span>
                    <h4 style="font-size: 1.05rem; font-weight: 700; margin-top: 0.1rem;">${escapeHtml(candidateTitle)}</h4>
                </div>
                <span class="score-badge">${Number(m.final_score).toFixed(1)} Signal Score</span>
            </div>
            
            <div style="font-size: 0.85rem; color: var(--text-secondary);">
                📍 <strong>Location:</strong> ${escapeHtml(candidateLocation || "Campus")}
            </div>

            <div class="signal-pills">
                <span class="pill">🧠 Semantic: ${(m.semantic_similarity * 100).toFixed(1)}%</span>
                <span class="pill" style="background: ${m.category_match ? 'var(--success-light)' : 'var(--warning-light)'}; color: ${m.category_match ? 'var(--success)' : 'var(--warning)'}; border-color: transparent;">
                    🏷️ Category: ${m.category_match ? "Exact Match (+20%)" : "Different"}
                </span>
                <span class="pill">📍 Location Overlap: ${(m.location_similarity * 100).toFixed(0)}%</span>
            </div>

            <div style="display: flex; gap: 0.5rem; justify-content: flex-end; margin-top: 0.5rem;">
                <button class="btn btn-outline btn-sm btn-match-claim" data-id="${candidateId}" data-title="${escapeHtml(candidateTitle)}">
                    Submit Claim
                </button>
            </div>
        </div>
    `;
}

function attachMatchCardActionListeners() {
    document.querySelectorAll(".btn-match-claim").forEach(btn => {
        btn.addEventListener("click", () => {
            const id = btn.getAttribute("data-id");
            const title = btn.getAttribute("data-title");
            closeModal("matchModal");
            openClaimModal(id, title);
        });
    });
}

// -------------------------------------------------------------
// 4. CLAIM MODAL & SUBMISSION
// -------------------------------------------------------------
function openClaimModal(itemId, itemTitle) {
    if (!auth.isAuthenticated()) {
        window.location.href = "login.html";
        return;
    }
    const itemTitleEl = document.getElementById("claimItemTitle");
    const itemIdInput = document.getElementById("claimItemId");

    if (itemTitleEl) itemTitleEl.textContent = itemTitle || "Item";
    if (itemIdInput) itemIdInput.value = itemId;

    const user = auth.getUser();
    if (user) {
        const nameInput = document.getElementById("claimantName");
        const contactInput = document.getElementById("claimantContact");
        if (nameInput && !nameInput.value) nameInput.value = user.full_name || "";
        if (contactInput && !contactInput.value) contactInput.value = user.email || "";
    }

    openModal("claimModal");
}

// -------------------------------------------------------------
// 5. CHAT ASSISTANT (DATABASE-BACKED SEARCH)
// -------------------------------------------------------------
function setupChatAssistant() {
    const fab = document.getElementById("chatToggleBtn");
    const drawer = document.getElementById("chatDrawer");
    const closeBtn = document.getElementById("chatCloseBtn");
    const form = document.getElementById("chatForm");
    const input = document.getElementById("chatInput");
    const messages = document.getElementById("chatMessages");

    if (!fab || !drawer) return;

    fab.addEventListener("click", () => {
        drawer.classList.toggle("active");
        if (drawer.classList.contains("active") && input) {
            input.focus();
        }
    });

    if (closeBtn) {
        closeBtn.addEventListener("click", () => {
            drawer.classList.remove("active");
        });
    }

    if (form) {
        form.addEventListener("submit", async (e) => {
            e.preventDefault();
            const query = input.value.trim();
            if (!query) return;

            // Append user bubble
            appendChatBubble(query, "user");
            input.value = "";

            // Typing placeholder
            const typingBubble = appendChatBubble("Searching campus database...", "assistant");

            try {
                const results = await api.searchItems(query);
                typingBubble.remove();

                if (!results || results.length === 0) {
                    appendChatBubble(
                        `I searched the campus records, but no active reports currently match "${escapeHtml(query)}". If you misplaced this item, click the "Report Lost Item" button at the top to register it!`,
                        "assistant"
                    );
                } else {
                    const topMatches = results.slice(0, 3);
                    let responseHtml = `Found <strong>${results.length}</strong> matching report(s) in the database:<br><br>`;
                    topMatches.forEach(item => {
                        const statusEmoji = item.status === "lost" ? "🔴 Lost" : "🟢 Found";
                        responseHtml += `• <strong>${escapeHtml(item.title)}</strong> (${statusEmoji})<br>&nbsp;&nbsp;📍 <em>${escapeHtml(item.location)}</em><br>`;
                    });
                    if (results.length > 3) {
                        responseHtml += `<br><em>+ ${results.length - 3} more items in browse list.</em>`;
                    }
                    appendChatBubble(responseHtml, "assistant", true);
                }
            } catch (err) {
                typingBubble.remove();
                appendChatBubble("Unable to search the database right now. Please check if the backend server is active.", "assistant");
            }
        });
    }

    function appendChatBubble(text, sender, isHtml = false) {
        const bubble = document.createElement("div");
        bubble.className = `chat-bubble ${sender}`;
        if (isHtml) {
            bubble.innerHTML = text;
        } else {
            bubble.textContent = text;
        }
        messages.appendChild(bubble);
        messages.scrollTop = messages.scrollHeight;
        return bubble;
    }
}

// -------------------------------------------------------------
// 6. EVENT LISTENERS SETUP
// -------------------------------------------------------------
function setupEventListeners() {
    document.getElementById("navBrowseLink")?.addEventListener("click", (event) => {
        event.preventDefault();
        document.querySelector(".tab-btn[data-status='all']")?.click();
        document.getElementById("browse")?.scrollIntoView({ behavior: "smooth" });
        history.replaceState(null, "", "#browse");
    });
    const navReportBtn = document.getElementById("navReportBtn");
    navReportBtn?.addEventListener("click", () => document.getElementById("reportLostBtn")?.click());
    const navAiMatchesBtn = document.getElementById("navAiMatchesBtn");
    navAiMatchesBtn?.addEventListener("click", () => document.getElementById("aiMatchesTabBtn")?.click());

    // Report Modal buttons
    const reportLostBtn = document.getElementById("reportLostBtn");
    const reportFoundBtn = document.getElementById("reportFoundBtn");

    if (reportLostBtn) {
        reportLostBtn.addEventListener("click", () => {
            if (!auth.isAuthenticated()) {
                window.location.href = "login.html";
                return;
            }
            document.getElementById("itemStatus").value = "lost";
            document.getElementById("reportModalTitle").textContent = "📢 Report a Lost Item";
            openModal("reportModal");
        });
    }

    if (reportFoundBtn) {
        reportFoundBtn.addEventListener("click", () => {
            if (!auth.isAuthenticated()) {
                window.location.href = "login.html";
                return;
            }
            document.getElementById("itemStatus").value = "found";
            document.getElementById("reportModalTitle").textContent = "🎁 Report a Found Item";
            openModal("reportModal");
        });
    }

    // Modal Close & Cancel
    document.querySelectorAll(".modal-close, .modal-cancel").forEach(btn => {
        btn.addEventListener("click", (e) => {
            const modal = e.target.closest(".modal-overlay");
            if (modal) modal.classList.remove("active");
        });
    });

    // Close on overlay backdrop
    document.querySelectorAll(".modal-overlay").forEach(overlay => {
        overlay.addEventListener("click", (e) => {
            if (e.target === overlay) overlay.classList.remove("active");
        });
    });

    // Navigation Tabs (Items vs AI Matches)
    document.querySelectorAll(".tab-btn").forEach(tab => {
        tab.addEventListener("click", () => {
            document.querySelectorAll(".tab-btn").forEach(t => t.classList.remove("active"));
            tab.classList.add("active");

            const tabType = tab.getAttribute("data-tab");
            const status = tab.getAttribute("data-status");

            const browseToolbar = document.getElementById("browseToolbar");
            const itemsGrid = document.getElementById("itemsGrid");
            const globalMatches = document.getElementById("globalMatchesContainer");

            if (tabType === "ai-matches") {
                currentView = "ai-matches";
                if (browseToolbar) browseToolbar.style.display = "none";
                if (itemsGrid) itemsGrid.style.display = "none";
                if (globalMatches) globalMatches.style.display = "block";
                loadGlobalMatches();
            } else {
                currentView = "items";
            currentFilter.status = status === "claimed" ? ["claimed", "resolved"] : (status || "all");
                if (browseToolbar) browseToolbar.style.display = "block";
                if (itemsGrid) itemsGrid.style.display = "grid";
                if (globalMatches) globalMatches.style.display = "none";
                loadItems();
            }
        });
    });

    // Filters
    const categorySelect = document.getElementById("categoryFilter");
    if (categorySelect) {
        categorySelect.addEventListener("change", (e) => {
            currentFilter.category = e.target.value;
            loadItems();
        });
    }

    const locationInput = document.getElementById("locationFilter");
    let locTimeout;
    if (locationInput) {
        locationInput.addEventListener("input", (e) => {
            clearTimeout(locTimeout);
            locTimeout = setTimeout(() => {
                currentFilter.location = e.target.value.trim();
                loadItems();
            }, 300);
        });
    }

    const searchInput = document.getElementById("searchInput");
    let searchTimeout;
    if (searchInput) {
        searchInput.addEventListener("input", (e) => {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(() => {
                currentFilter.search = e.target.value.trim();
                loadItems();
            }, 300);
        });
    }

    const resetBtn = document.getElementById("resetFiltersBtn");
    if (resetBtn) {
        resetBtn.addEventListener("click", () => {
            currentFilter.status = "all";
            currentFilter.category = "all";
            currentFilter.location = "";
            currentFilter.search = "";
            if (categorySelect) categorySelect.value = "all";
            if (locationInput) locationInput.value = "";
            if (searchInput) searchInput.value = "";
            document.querySelectorAll(".tab-btn[data-tab='items']").forEach(t => {
                t.classList.toggle("active", t.getAttribute("data-status") === "all");
            });
            loadItems();
        });
    }

    // Report Form Submission (POST /api/items/)
    const reportForm = document.getElementById("reportForm");
    const imageInput = document.getElementById("itemImage");
    const imagePreview = document.getElementById("itemImagePreview");
    let imagePreviewUrl = null;
    const clearImagePreview = () => {
        if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
        imagePreviewUrl = null;
        if (imagePreview) {
            imagePreview.replaceChildren();
            imagePreview.hidden = true;
        }
    };
    imageInput?.addEventListener("change", () => {
        clearImagePreview();
        const file = imageInput.files?.[0];
        if (!file || !imagePreview) return;
        if (!file.type.startsWith("image/")) {
            showToast("Choose an image file to preview.", "error");
            imageInput.value = "";
            return;
        }
        imagePreviewUrl = URL.createObjectURL(file);
        const image = document.createElement("img");
        image.src = imagePreviewUrl;
        image.alt = "Selected item photo preview";
        imagePreview.append(image);
        imagePreview.hidden = false;
    });
    if (reportForm) {
        reportForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            const submitBtn = reportForm.querySelector("button[type='submit']");
            submitBtn.disabled = true;
            submitBtn.textContent = "Submitting to database...";

            try {
                let imageUrl = null;
                const fileInput = document.getElementById("itemImage");
                if (fileInput && fileInput.files && fileInput.files[0]) {
                    const uploadRes = await api.uploadImage(fileInput.files[0]);
                    imageUrl = uploadRes.url;
                }

                const itemData = {
                    title: document.getElementById("itemTitle").value.trim(),
                    category: document.getElementById("itemCategory").value,
                    location: document.getElementById("itemLocation").value.trim(),
                    status: document.getElementById("itemStatus").value,
                    description: document.getElementById("itemDescription").value.trim(),
                    date_event: document.getElementById("itemDate").value || null,
                    contact_info: document.getElementById("itemContact").value.trim() || null,
                    image_url: imageUrl
                };

                const createdItem = await api.createItem(itemData);
                showToast(`Report #${createdItem.id} submitted successfully!`);
                closeModal("reportModal");
                reportForm.reset();
                clearImagePreview();

                // Switch back to browse view and refresh list
                const allTab = document.querySelector(".tab-btn[data-status='all']");
                if (allTab) allTab.click();
                else loadItems();
            } catch (err) {
                showToast(err.message || "Failed to submit item report", "error");
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = "Submit Report";
            }
        });
    }

    // Claim Form Submission (POST /api/claims/)
    const claimForm = document.getElementById("claimForm");
    if (claimForm) {
        claimForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            const submitBtn = claimForm.querySelector("button[type='submit']");
            submitBtn.disabled = true;
            submitBtn.textContent = "Submitting claim...";

            try {
                const claimData = {
                    item_id: parseInt(document.getElementById("claimItemId").value, 10),
                    claimant_name: document.getElementById("claimantName").value.trim(),
                    claimant_contact: document.getElementById("claimantContact").value.trim(),
                    proof_description: document.getElementById("proofDescription").value.trim()
                };

                const response = await api.submitClaim(claimData);
                showToast(`Claim #${response.id} submitted! Pending administrator verification.`);
                closeModal("claimModal");
                claimForm.reset();
                loadItems(); // refresh claim counts
            } catch (err) {
                showToast(err.message || "Failed to submit claim request", "error");
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = "Submit Claim Request";
            }
        });
    }
}

// App Initialization
document.addEventListener("DOMContentLoaded", async () => {
    initTheme();
    await auth.initialize();
    auth.updateNavAuth();
    setupEventListeners();
    setupChatAssistant();
    loadItems();
});
