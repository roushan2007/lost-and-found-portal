const express = require("express");
const { createAuthMiddleware } = require("../middleware/auth");
const { HttpError } = require("../utils/httpError");

const MATCH_ITEM_SELECT = Object.freeze({
  id: true,
  title: true,
  description: true,
  category: true,
  status: true,
  location: true,
  isApproved: true,
});
const MATCH_TARGET_SELECT = Object.freeze({ ...MATCH_ITEM_SELECT, userId: true });
const MATCH_FIELDS = [
  "lost_item_id",
  "found_item_id",
  "lost_item_title",
  "found_item_title",
  "lost_item_category",
  "found_item_category",
  "lost_item_location",
  "found_item_location",
  "semantic_similarity",
  "category_match",
  "location_similarity",
  "final_score",
];

function parseInteger(value, name, fallback, min, max) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^\d+$/.test(value)) throw new HttpError(422, `${name} must be an integer`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new HttpError(422, `${name} must be between ${min} and ${max}`);
  }
  return parsed;
}

function parseMinimumScore(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || value.trim() === "") throw new HttpError(422, "min_score must be between 0 and 100");
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) throw new HttpError(422, "min_score must be between 0 and 100");
  return parsed;
}

function serviceItem(item) {
  return {
    id: item.id,
    title: item.title,
    description: item.description,
    category: item.category,
    status: item.status,
    location: item.location,
    is_approved: item.isApproved === true,
  };
}

function validOptionalString(value) {
  return value === null || typeof value === "string";
}

function normalizeMatch(match, lostIds, foundIds) {
  if (!match || typeof match !== "object" || Array.isArray(match)) return null;
  if (!Number.isSafeInteger(match.lost_item_id) || !lostIds.has(match.lost_item_id)
    || !Number.isSafeInteger(match.found_item_id) || !foundIds.has(match.found_item_id)
    || typeof match.lost_item_title !== "string" || typeof match.found_item_title !== "string"
    || !validOptionalString(match.lost_item_category) || !validOptionalString(match.found_item_category)
    || !validOptionalString(match.lost_item_location) || !validOptionalString(match.found_item_location)
    || typeof match.category_match !== "boolean"
    || !Number.isFinite(match.semantic_similarity) || match.semantic_similarity < 0 || match.semantic_similarity > 1
    || !Number.isFinite(match.location_similarity) || match.location_similarity < 0 || match.location_similarity > 1
    || !Number.isFinite(match.final_score) || match.final_score < 0 || match.final_score > 100) {
    return null;
  }

  return Object.fromEntries(MATCH_FIELDS.map((field) => [field, match[field]]));
}

function validateServiceMatches(payload, lostItems, foundItems, limit) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !Array.isArray(payload.matches)) return null;
  if (!Number.isSafeInteger(payload.matches_count) || payload.matches_count !== payload.matches.length || payload.matches.length > limit) return null;

  const lostIds = new Set(lostItems.map((item) => item.id));
  const foundIds = new Set(foundItems.map((item) => item.id));
  const matches = [];
  const seenPairs = new Set();
  for (const rawMatch of payload.matches) {
    const match = normalizeMatch(rawMatch, lostIds, foundIds);
    if (!match || (matches.length && match.final_score > matches[matches.length - 1].final_score)) return null;
    const key = `${match.lost_item_id}:${match.found_item_id}`;
    if (seenPairs.has(key)) return null;
    seenPairs.add(key);
    matches.push(match);
  }
  return matches;
}

async function callPythonMatching({ matchingConfig, fetchImpl, path, body }) {
  if (!matchingConfig.serviceUrl || !matchingConfig.serviceToken || matchingConfig.serviceToken.length < 32) {
    throw new HttpError(503, "AI matching service is not configured");
  }

  let response;
  try {
    response = await fetchImpl(`${matchingConfig.serviceUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${matchingConfig.serviceToken}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(matchingConfig.timeoutMs),
    });
  } catch {
    throw new HttpError(503, "AI matching service is unavailable");
  }
  if (!response.ok) {
    throw new HttpError(response.status >= 500 ? 503 : 502, "AI matching service could not complete the request");
  }
  try {
    return await response.json();
  } catch {
    throw new HttpError(502, "AI matching service returned an invalid response");
  }
}

function createMatchesRouter({ prisma, config, matchingConfig, fetchImpl = globalThis.fetch }) {
  const router = express.Router();
  const { optionalAuthenticate } = createAuthMiddleware({ prisma, config });

  router.get("/", async (req, res, next) => {
    try {
      const minScore = parseMinimumScore(req.query.min_score, matchingConfig.minScore);
      const limit = parseInteger(req.query.limit, "limit", 20, 1, 100);
      const [lostItems, foundItems] = await Promise.all([
        prisma.item.findMany({ where: { status: "lost", isApproved: true }, select: MATCH_ITEM_SELECT }),
        prisma.item.findMany({ where: { status: "found", isApproved: true }, select: MATCH_ITEM_SELECT }),
      ]);
      const totalPairs = lostItems.length * foundItems.length;
      if (totalPairs === 0) return res.json({ total_pairs_evaluated: 0, matches_count: 0, matches: [] });

      const payload = await callPythonMatching({
        matchingConfig,
        fetchImpl,
        path: "/internal/matches/global",
        body: {
          lost_items: lostItems.map(serviceItem),
          found_items: foundItems.map(serviceItem),
          min_score: minScore,
          limit,
        },
      });
      const matches = validateServiceMatches(payload, lostItems, foundItems, limit);
      if (!matches) throw new HttpError(502, "AI matching service returned an invalid response");
      return res.json({ total_pairs_evaluated: totalPairs, matches_count: matches.length, matches });
    } catch (error) {
      return next(error);
    }
  });

  router.get("/:item_id", optionalAuthenticate, async (req, res, next) => {
    try {
      const id = parseInteger(req.params.item_id, "item_id", null, 1, Number.MAX_SAFE_INTEGER);
      const minScore = parseMinimumScore(req.query.min_score, matchingConfig.minScore);
      const limit = parseInteger(req.query.limit, "limit", 10, 1, 50);
      const target = await prisma.item.findUnique({ where: { id }, select: MATCH_TARGET_SELECT });
      if (!target) throw new HttpError(404, `Item with ID ${id} not found`);

      const isOwner = req.currentUser?.id === target.userId;
      const isAdmin = req.currentUser?.role === "admin";
      if (target.isApproved !== true && !isOwner && !isAdmin) {
        throw new HttpError(404, `Item with ID ${id} not found`);
      }

      const targetStatus = (target.status || "").toLowerCase();
      if (targetStatus !== "lost" && targetStatus !== "found") {
        return res.json({
          target_item_id: target.id,
          target_item_title: target.title,
          target_item_status: target.status,
          matches_count: 0,
          matches: [],
        });
      }
      const oppositeStatus = targetStatus === "lost" ? "found" : "lost";
      const candidates = await prisma.item.findMany({
        where: { status: oppositeStatus, isApproved: true, id: { not: target.id } },
        select: MATCH_ITEM_SELECT,
      });
      if (candidates.length === 0) {
        return res.json({
          target_item_id: target.id,
          target_item_title: target.title,
          target_item_status: target.status,
          matches_count: 0,
          matches: [],
        });
      }

      const lostItems = targetStatus === "lost" ? [target] : candidates;
      const foundItems = targetStatus === "found" ? [target] : candidates;
      const payload = await callPythonMatching({
        matchingConfig,
        fetchImpl,
        path: "/internal/matches/item",
        body: { target_item: serviceItem(target), candidate_items: candidates.map(serviceItem), min_score: minScore, limit },
      });
      const matches = validateServiceMatches(payload, lostItems, foundItems, limit);
      if (!matches) throw new HttpError(502, "AI matching service returned an invalid response");
      return res.json({
        target_item_id: target.id,
        target_item_title: target.title,
        target_item_status: target.status,
        matches_count: matches.length,
        matches,
      });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = {
  createMatchesRouter,
  normalizeMatch,
  parseInteger,
  parseMinimumScore,
  serviceItem,
  validateServiceMatches,
};
