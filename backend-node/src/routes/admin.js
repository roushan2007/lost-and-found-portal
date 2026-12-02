const express = require("express");
const { createAuthMiddleware } = require("../middleware/auth");
const { HttpError } = require("../utils/httpError");
const { serializableTransaction } = require("../utils/transactions");

function parseItemId(value) {
  if (!/^\d+$/.test(value)) throw new HttpError(422, "item_id must be a positive integer");
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(422, "item_id must be a positive integer");
  return id;
}

function createAdminRouter({ prisma, config }) {
  const router = express.Router();
  const { authenticate, requireAdmin } = createAuthMiddleware({ prisma, config });
  router.use(authenticate, requireAdmin);

  router.get("/stats", async (req, res, next) => {
    try {
      const [itemGroups, pendingClaims] = await Promise.all([
        prisma.item.groupBy({ by: ["status"], _count: { _all: true } }),
        prisma.claim.count({ where: { status: "pending" } }),
      ]);
      const counts = new Map(itemGroups.map((group) => [String(group.status ?? "").toLowerCase(), group._count._all]));
      const total = itemGroups.reduce((sum, group) => sum + group._count._all, 0);
      return res.json({
        total_items: total,
        lost_items: counts.get("lost") || 0,
        found_items: counts.get("found") || 0,
        claimed_items: counts.get("claimed") || 0,
        resolved_items: counts.get("resolved") || 0,
        pending_claims: pendingClaims,
      });
    } catch (error) {
      return next(error);
    }
  });

  router.delete("/items/:item_id", async (req, res, next) => {
    try {
      const id = parseItemId(req.params.item_id);
      await serializableTransaction(prisma, async (tx) => {
        const item = await tx.item.findUnique({
          where: { id },
          select: { id: true, status: true, _count: { select: { claims: true } } },
        });
        if (!item) throw new HttpError(404, "Case not found");
        if (item.status !== "resolved") throw new HttpError(409, "Only resolved cases can be deleted");
        if (item._count.claims > 0) {
          throw new HttpError(409, "This case has associated claims and cannot be deleted while preserving claim records");
        }
        await tx.item.delete({ where: { id } });
      });
      return res.status(204).end();
    } catch (error) {
      if (error?.code === "P2003") return next(new HttpError(409, "This case cannot be deleted while related records exist"));
      if (error?.code === "P2025") return next(new HttpError(404, "Case not found"));
      return next(error);
    }
  });

  return router;
}

module.exports = { createAdminRouter, parseItemId };
