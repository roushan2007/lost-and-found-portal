const test = require("node:test");
const assert = require("node:assert/strict");
const { makeDemoItems, makeDemoClaims } = require("../src/cli/seed-demo");

test("demo items use supported fields and statuses without image paths", () => {
  const items = makeDemoItems(new Date("2026-12-02T12:00:00.000Z"));

  assert.equal(items.length, 12);
  assert.equal(items.filter((item) => item.status === "lost").length, 6);
  assert.equal(items.filter((item) => item.status === "found").length, 6);
  assert.ok(items.every((item) => item.imageUrl === null));
  assert.ok(items.every((item) => item.userId === undefined && Number.isInteger(item.studentIndex)));
  assert.ok(items.every((item) => item.title.length >= 2 && item.title.length <= 150));
  assert.ok(items.every((item) => item.description.length >= 5));
  assert.ok(items.every((item) => item.category.length <= 50));
  assert.ok(items.every((item) => item.location.length <= 150));
  assert.equal(new Set(items.map((item) => item.key)).size, 12);
});

test("demo claims target found demo items and pass claim field limits", () => {
  const itemsByKey = new Map(makeDemoItems().map((item) => [item.key, item]));
  const claims = makeDemoClaims();

  assert.equal(claims.length, 4);
  for (const claim of claims) {
    const item = itemsByKey.get(claim.itemKey);
    assert.ok(item);
    assert.equal(item.status, "found");
    assert.ok(claim.proof.length >= 10);
    assert.ok(claim.studentIndex >= 0 && claim.studentIndex < 3);
  }
});
