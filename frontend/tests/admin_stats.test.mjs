import test from "node:test";
import assert from "node:assert/strict";
import { ADMIN_STAT_FIELDS, loadAdminStats, renderAdminStats } from "../js/adminStats.mjs";

function makeDocument() {
    const elements = Object.fromEntries(
        [...Object.keys(ADMIN_STAT_FIELDS), "statsError"].map(id => [id, { textContent: "…", hidden: id === "statsError" }])
    );
    return {
        elements,
        getElementById(id) {
            return elements[id] || null;
        }
    };
}

test("dashboard renders actual zero counts as 0", () => {
    const document = makeDocument();
    renderAdminStats(document, {
        total_items: 0,
        lost_items: 0,
        found_items: 0,
        claimed_items: 0,
        resolved_items: 0,
        pending_claims: 0
    });

    for (const id of Object.keys(ADMIN_STAT_FIELDS)) {
        assert.equal(document.elements[id].textContent, "0");
        assert.notEqual(document.elements[id].textContent, "—");
    }
    assert.equal(document.elements.statsError.hidden, true);
});

test("dashboard renders all nonzero values from the API response", () => {
    const document = makeDocument();
    renderAdminStats(document, {
        total_items: 20,
        lost_items: 8,
        found_items: 4,
        claimed_items: 3,
        resolved_items: 5,
        pending_claims: 2
    });

    assert.deepEqual(
        Object.fromEntries(Object.keys(ADMIN_STAT_FIELDS).map(id => [id, document.elements[id].textContent])),
        {
            statTotalItems: "20",
            statLostItems: "8",
            statFoundItems: "4",
            statClaimedItems: "3",
            statResolvedItems: "5",
            statPendingClaims: "2"
        }
    );
});

test("statistics API errors are displayed and never disguised as zero or dashes", async () => {
    const document = makeDocument();
    const apiClient = {
        async getAdminStats() {
            const error = new Error("Not Found");
            error.status = 404;
            throw error;
        }
    };
    const loaded = await loadAdminStats(apiClient, document);

    assert.equal(loaded, false);
    assert.equal(document.elements.statsError.hidden, false);
    assert.match(document.elements.statsError.textContent, /does not expose the statistics route/);
    for (const id of Object.keys(ADMIN_STAT_FIELDS)) {
        assert.equal(document.elements[id].textContent, "!");
        assert.notEqual(document.elements[id].textContent, "—");
    }
});

test("expired admin sessions invoke the login redirect handler", async () => {
    const document = makeDocument();
    const apiClient = {
        async getAdminStats() {
            const error = new Error("Authentication required");
            error.status = 401;
            throw error;
        }
    };
    let redirected = false;
    const loaded = await loadAdminStats(apiClient, document, () => { redirected = true; });

    assert.equal(loaded, false);
    assert.equal(redirected, true);
    assert.equal(document.elements.statsError.hidden, true);
});

test("invalid statistics payloads are rejected instead of displaying misleading values", () => {
    const document = makeDocument();
    assert.throws(() => renderAdminStats(document, { total_items: "0" }), /Invalid statistics value/);
});
