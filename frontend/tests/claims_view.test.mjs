import assert from "node:assert/strict";
import test from "node:test";
import { renderStudentClaims, renderStudentClaimsError } from "../js/claims.mjs";

function container() {
    return { innerHTML: "" };
}

test("student claim view renders each supported review status with item context", () => {
    const target = container();
    renderStudentClaims(target, [
        { id: 1, item_id: 12, item_title: "Blue notebook", status: "pending", created_at: "2026-12-01T10:00:00Z" },
        { id: 2, item_id: 13, item_title: "Wallet", status: "approved", created_at: "2026-12-01T10:00:00Z" },
        { id: 3, item_id: 14, item_title: "Keys", status: "rejected", created_at: "2026-12-01T10:00:00Z" }
    ]);

    assert.match(target.innerHTML, /Blue notebook/);
    assert.match(target.innerHTML, /Pending review/);
    assert.match(target.innerHTML, /Approved/);
    assert.match(target.innerHTML, /Rejected/);
    assert.equal((target.innerHTML.match(/class="match-card claim-status-card"/g) || []).length, 3);
});

test("student claim view escapes API text and does not render proof or contact fields", () => {
    const target = container();
    renderStudentClaims(target, [{
        id: 1,
        item_id: 12,
        item_title: '<img src=x onerror="alert(1)">',
        status: "pending",
        claimant_contact: "private@example.invalid",
        proof_description: "private ownership proof",
        created_at: "2026-12-01T10:00:00Z"
    }]);

    assert.match(target.innerHTML, /&lt;img/);
    assert.doesNotMatch(target.innerHTML, /<img/);
    assert.doesNotMatch(target.innerHTML, /private@example\.invalid|private ownership proof/);
});

test("empty and error claim states are readable", () => {
    const target = container();
    renderStudentClaims(target, []);
    assert.match(target.innerHTML, /have not submitted any claims/i);
    renderStudentClaimsError(target);
    assert.match(target.innerHTML, /role="alert"/);
    assert.match(target.innerHTML, /could not be loaded/i);
});
