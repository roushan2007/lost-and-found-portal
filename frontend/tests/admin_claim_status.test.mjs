import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const adminHtml = readFileSync(new URL("../admin.html", import.meta.url), "utf8");

test("admin claim status is escaped before insertion into the dashboard HTML", () => {
    assert.match(adminHtml, /\$\{escapeHtml\(c\.status\)\}/);
    assert.doesNotMatch(adminHtml, /\$\{c\.status\}/);
});
