const express = require("express");
const { createAuthMiddleware } = require("../middleware/auth");
const { HttpError } = require("../utils/httpError");
const { stringLength } = require("../utils/validation");
const { serializableTransaction } = require("../utils/transactions");

const CLAIM_STATUSES = new Set(["pending", "approved", "rejected"]);
const CLAIM_TRANSITIONS = new Set([
  "pending:approved",
  "pending:rejected",
  "approved:rejected",
  "rejected:approved",
]);
const CLAIM_SELECT = Object.freeze({
  id: true,
  itemId: true,
  userId: true,
  claimantName: true,
  claimantContact: true,
  proofDescription: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  item: { select: { title: true } },
});

function rejectUnknownFields(body, allowed) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(422, "Request body must be an object");
  if (Object.keys(body).some((field) => !allowed.has(field))) throw new HttpError(422, "Request contains unsupported fields");
}

function requiredString(value, field, min, max = Infinity) {
  if (typeof value !== "string") throw new HttpError(422, `${field} is required`);
  const normalized = value.trim();
  const length = stringLength(normalized);
  if (length < min || length > max) throw new HttpError(422, `${field} has an invalid length`);
  return normalized;
}

function parseId(value, field) {
  if (!/^\d+$/.test(value)) throw new HttpError(422, `${field} must be a positive integer`);
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(422, `${field} must be a positive integer`);
  return id;
}

function toClaimResponse(claim) {
  return {
    id: claim.id,
    item_id: claim.itemId,
    item_title: claim.item?.title ?? null,
    user_id: claim.userId,
    claimant_name: claim.claimantName,
    claimant_contact: claim.claimantContact,
    proof_description: claim.proofDescription,
    status: claim.status,
    created_at: claim.createdAt,
    updated_at: claim.updatedAt,
  };
}

function validateClaimSubmission(body) {
  rejectUnknownFields(body, new Set(["item_id", "claimant_name", "claimant_contact", "proof_description"]));
  if (!Number.isSafeInteger(body.item_id) || body.item_id < 1) throw new HttpError(422, "item_id must be a positive integer");
  return {
    itemId: body.item_id,
    claimantName: requiredString(body.claimant_name, "claimant_name", 2, 100),
    claimantContact: requiredString(body.claimant_contact, "claimant_contact", 3, 150),
    proofDescription: requiredString(body.proof_description, "proof_description", 10),
  };
}

function validateStatusUpdate(body) {
  rejectUnknownFields(body, new Set(["status"]));
  if (typeof body.status !== "string" || !CLAIM_STATUSES.has(body.status)) {
    throw new HttpError(422, "status must be pending, approved, or rejected");
  }
  return body.status;
}

async function updateClaimStatus(prisma, claimId, requestedStatus) {
  return serializableTransaction(prisma, async (tx) => {
    const claim = await tx.claim.findUnique({ where: { id: claimId }, include: { item: true } });
    if (!claim) throw new HttpError(404, `Claim with ID ${claimId} not found`);
    const currentStatus = claim.status;
    if (requestedStatus === currentStatus) return claim;
    if (!CLAIM_TRANSITIONS.has(`${currentStatus}:${requestedStatus}`)) {
      throw new HttpError(409, `Cannot change claim status from '${currentStatus}' to '${requestedStatus}'`);
    }

    if (requestedStatus === "approved") {
      if (!claim.item) throw new HttpError(409, "The item associated with this claim no longer exists");
      const otherApproved = await tx.claim.findFirst({
        where: { itemId: claim.itemId, status: "approved", id: { not: claim.id } },
        select: { id: true },
      });
      if (otherApproved) throw new HttpError(409, "Another claim for this item is already approved");

      await tx.item.update({ where: { id: claim.itemId }, data: { status: "claimed" } });
      return tx.claim.update({
        where: { id: claim.id },
        data: { status: "approved", previousItemStatus: claim.item.status },
        include: { item: { select: { title: true } } },
      });
    }

    if (currentStatus === "approved" && requestedStatus === "rejected") {
      if (!claim.item || claim.previousItemStatus === null || claim.previousItemStatus === undefined) {
        throw new HttpError(409, "Cannot safely reject this approved claim because its previous item status is unknown");
      }
      const otherApproved = await tx.claim.findFirst({
        where: { itemId: claim.itemId, status: "approved", id: { not: claim.id } },
        select: { id: true },
      });
      if (!otherApproved) {
        await tx.item.update({ where: { id: claim.itemId }, data: { status: claim.previousItemStatus } });
      }
    }

    return tx.claim.update({
      where: { id: claim.id },
      data: { status: requestedStatus },
      include: { item: { select: { title: true } } },
    });
  });
}

function createClaimsRouter({ prisma, config }) {
  const router = express.Router();
  const { authenticate, requireAdmin } = createAuthMiddleware({ prisma, config });

  router.post("/", authenticate, async (req, res, next) => {
    try {
      const data = validateClaimSubmission(req.body);
      const claim = await prisma.$transaction(async (tx) => {
        const item = await tx.item.findUnique({ where: { id: data.itemId }, select: { id: true } });
        if (!item) throw new HttpError(404, `Target item with ID ${data.itemId} does not exist`);
        return tx.claim.create({
          data: { ...data, userId: req.currentUser.id, status: "pending" },
          include: { item: { select: { title: true } } },
        });
      });
      return res.status(201).json(toClaimResponse(claim));
    } catch (error) {
      return next(error);
    }
  });

  router.get("/mine", authenticate, async (req, res, next) => {
    try {
      const claims = await prisma.claim.findMany({
        where: { userId: req.currentUser.id },
        orderBy: { createdAt: "desc" },
        select: CLAIM_SELECT,
      });
      return res.json(claims.map(toClaimResponse));
    } catch (error) {
      return next(error);
    }
  });

  router.get("/", authenticate, requireAdmin, async (req, res, next) => {
    try {
      const where = {};
      if (req.query.item_id !== undefined) {
        if (!/^\d+$/.test(req.query.item_id)) throw new HttpError(422, "item_id must be an integer");
        where.itemId = Number(req.query.item_id);
      }
      if (typeof req.query.status === "string" && req.query.status && req.query.status.toLowerCase() !== "all") {
        where.status = req.query.status.toLowerCase();
      }
      const claims = await prisma.claim.findMany({
        where,
        orderBy: { createdAt: "desc" },
        select: CLAIM_SELECT,
      });
      return res.json(claims.map(toClaimResponse));
    } catch (error) {
      return next(error);
    }
  });

  router.patch("/:claim_id/status", authenticate, requireAdmin, async (req, res, next) => {
    try {
      const id = parseId(req.params.claim_id, "claim_id");
      const requestedStatus = validateStatusUpdate(req.body);
      const claim = await updateClaimStatus(prisma, id, requestedStatus);
      return res.json(toClaimResponse(claim));
    } catch (error) {
      return next(error);
    }
  });

  router.get("/:claim_id", authenticate, async (req, res, next) => {
    try {
      const id = parseId(req.params.claim_id, "claim_id");
      const claim = await prisma.claim.findUnique({ where: { id }, select: CLAIM_SELECT });
      if (!claim) throw new HttpError(404, `Claim with ID ${id} not found`);
      if (req.currentUser.role !== "admin" && claim.userId !== req.currentUser.id) {
        throw new HttpError(403, "You may only access your own claims");
      }
      return res.json(toClaimResponse(claim));
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = {
  CLAIM_SELECT,
  createClaimsRouter,
  parseId,
  toClaimResponse,
  updateClaimStatus,
  validateClaimSubmission,
  validateStatusUpdate,
};
