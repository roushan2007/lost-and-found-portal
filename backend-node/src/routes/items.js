const express = require("express");
const multer = require("multer");
const { randomUUID } = require("node:crypto");
const { loadUploadConfig } = require("../config/uploads");
const { createAuthMiddleware } = require("../middleware/auth");
const { HttpError } = require("../utils/httpError");
const { stringLength } = require("../utils/validation");
const { validateUpload, saveImage } = require("../services/uploadStorage");

const ITEM_FIELDS = [
  "id", "title", "description", "category", "status", "location", "dateEvent",
  "imageUrl", "isApproved", "createdAt", "updatedAt",
];
const ITEM_DETAIL_SELECT = Object.freeze(Object.fromEntries(ITEM_FIELDS.map((field) => [field, true])));
const ITEM_LIST_SELECT = Object.freeze({
  ...ITEM_DETAIL_SELECT,
  _count: { select: { claims: true } },
});
const ITEM_STATUSES = new Set(["lost", "found", "claimed", "resolved"]);
const INITIAL_STATUSES = new Set(["lost", "found"]);
const CREATE_FIELDS = new Set([
  "title", "description", "category", "status", "location", "date_event", "contact_info", "image_url",
]);
const UPDATE_FIELDS = new Set([...CREATE_FIELDS, "is_approved"]);

function rejectUnknownFields(body, allowed) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(422, "Request body must be an object");
  }
  if (Object.keys(body).some((field) => !allowed.has(field))) {
    throw new HttpError(422, "Request contains unsupported fields");
  }
}

function validateString(value, field, { required = false, min = 0, max = Infinity, nullable = false } = {}) {
  if (value === undefined) {
    if (required) throw new HttpError(422, `${field} is required`);
    return undefined;
  }
  if (value === null && nullable) return null;
  if (typeof value !== "string") throw new HttpError(422, `${field} must be a string`);
  const length = stringLength(value);
  if (length < min || length > max) throw new HttpError(422, `${field} has an invalid length`);
  return value;
}

function validateCreateItem(body) {
  rejectUnknownFields(body, CREATE_FIELDS);
  const title = validateString(body.title, "title", { required: true, min: 2, max: 150 }).trim();
  const description = validateString(body.description, "description", { required: true, min: 5 }).trim();
  const category = validateString(body.category, "category", { required: true, max: 50 }).trim();
  const status = validateString(body.status, "status", { required: true });
  const location = validateString(body.location, "location", { required: true, max: 150 }).trim();
  if (!INITIAL_STATUSES.has(status)) throw new HttpError(422, "New reports must have lost or found status");

  return {
    title,
    description,
    category,
    status,
    location,
    dateEvent: validateString(body.date_event, "date_event", { max: 50, nullable: true }),
    contactInfo: validateString(body.contact_info, "contact_info", { max: 150, nullable: true }),
    imageUrl: validateString(body.image_url, "image_url", { max: 255, nullable: true }),
  };
}

function validateItemUpdate(body) {
  rejectUnknownFields(body, UPDATE_FIELDS);
  const data = {};
  const stringFields = [
    ["title", "title", { min: 2, max: 150 }],
    ["description", "description", { min: 5 }],
    ["category", "category", { max: 50 }],
    ["location", "location", { max: 150 }],
    ["date_event", "dateEvent", { max: 50, nullable: true }],
    ["contact_info", "contactInfo", { max: 150, nullable: true }],
    ["image_url", "imageUrl", { max: 255, nullable: true }],
  ];

  for (const [inputKey, outputKey, rules] of stringFields) {
    if (!Object.hasOwn(body, inputKey)) continue;
    const nullable = rules.nullable === true;
    data[outputKey] = validateString(body[inputKey], inputKey, rules);
    if (!nullable && data[outputKey] === null) throw new HttpError(422, `${inputKey} cannot be null`);
  }
  if (Object.hasOwn(body, "status")) {
    const status = validateString(body.status, "status", { required: true });
    if (!ITEM_STATUSES.has(status)) throw new HttpError(422, "status is invalid");
    data.status = status;
  }
  if (Object.hasOwn(body, "is_approved")) {
    if (typeof body.is_approved !== "boolean") throw new HttpError(422, "is_approved must be a boolean");
    data.isApproved = body.is_approved;
  }
  return data;
}

function parseItemId(value) {
  if (!/^\d+$/.test(value)) throw new HttpError(422, "item_id must be a positive integer");
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(422, "item_id must be a positive integer");
  return id;
}

function parsePagination(value, fallback, name) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) throw new HttpError(422, `${name} must be a non-negative integer`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > 1000000) {
    throw new HttpError(422, `${name} is out of range`);
  }
  return parsed;
}

function toItemResponse(item, { includePrivate = false } = {}) {
  return {
    id: item.id,
    title: item.title,
    description: item.description,
    category: item.category,
    status: item.status,
    location: item.location,
    date_event: item.dateEvent,
    contact_info: includePrivate ? item.contactInfo : null,
    image_url: item.imageUrl,
    user_id: includePrivate ? item.userId : null,
    is_approved: item.isApproved,
    claims_count: item._count?.claims ?? item.claims_count ?? 0,
    created_at: item.createdAt,
    updated_at: item.updatedAt,
  };
}

function parseFilters(query) {
  const where = { isApproved: true };
  if (typeof query.status === "string" && query.status.trim() && query.status.toLowerCase() !== "all") {
    const statuses = query.status.split(",").map((status) => status.trim().toLowerCase()).filter(Boolean);
    if (statuses.some((status) => !ITEM_STATUSES.has(status))) throw new HttpError(422, "status filter is invalid");
    if (statuses.length) where.status = { in: [...new Set(statuses)] };
  }
  if (typeof query.category === "string" && query.category && query.category.toLowerCase() !== "all") {
    where.category = query.category;
  }
  if (typeof query.location === "string" && query.location && query.location.toLowerCase() !== "all") {
    where.location = { contains: query.location, mode: "insensitive" };
  }
  if (typeof query.search === "string" && query.search) {
    where.OR = ["title", "description", "location"].map((field) => ({
      [field]: { contains: query.search, mode: "insensitive" },
    }));
  }
  return where;
}

function createUploadParser(maxUploadBytes) {
  const parser = multer({
    storage: multer.memoryStorage(),
    preservePath: true,
    limits: { fileSize: maxUploadBytes, files: 1, fields: 0, parts: 1 },
  }).single("file");

  return (req, res, next) => parser(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") return next(new HttpError(413, "Image exceeds the configured upload size limit"));
      return next(new HttpError(400, "Upload must contain one image in the file field only"));
    }
    return next(error);
  });
}

function createItemsRouter({ prisma, config, uploadConfig = loadUploadConfig(), uploadIdFactory = randomUUID }) {
  const router = express.Router();
  const { authenticate, requireAdmin, optionalAuthenticate } = createAuthMiddleware({ prisma, config });
  const parseImageUpload = createUploadParser(uploadConfig.maxUploadBytes);

  router.post("/upload", authenticate, parseImageUpload, async (req, res, next) => {
    try {
      if (!req.file) throw new HttpError(400, "An image file is required in the file field");
      const extension = validateUpload(req.file);
      const filename = await saveImage({
        file: req.file,
        extension,
        uploadDir: uploadConfig.uploadDir,
        idFactory: uploadIdFactory,
      });
      return res.status(200).json({ filename, url: `/uploads/${filename}` });
    } catch (error) {
      return next(error);
    }
  });

  router.get("/", async (req, res, next) => {
    try {
      const limit = parsePagination(req.query.limit, 50, "limit");
      const offset = parsePagination(req.query.offset, 0, "offset");
      const items = await prisma.item.findMany({
        where: parseFilters(req.query),
        orderBy: { createdAt: "desc" },
        skip: offset,
        take: limit,
        select: ITEM_LIST_SELECT,
      });
      return res.json(items.map((item) => toItemResponse(item)));
    } catch (error) {
      return next(error);
    }
  });

  router.get("/mine", authenticate, async (req, res, next) => {
    try {
      const items = await prisma.item.findMany({
        where: { userId: req.currentUser.id },
        orderBy: { createdAt: "desc" },
        select: { ...ITEM_LIST_SELECT, contactInfo: true, userId: true },
      });
      return res.json(items.map((item) => toItemResponse(item, { includePrivate: true })));
    } catch (error) {
      return next(error);
    }
  });

  // Preserve the existing admin-only item-claims lookup used by the FastAPI API.
  router.get("/:item_id/claims", authenticate, requireAdmin, async (req, res, next) => {
    try {
      const id = parseItemId(req.params.item_id);
      const item = await prisma.item.findUnique({ where: { id }, select: { id: true, title: true } });
      if (!item) throw new HttpError(404, `Item with ID ${id} not found`);
      const claims = await prisma.claim.findMany({
        where: { itemId: id },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          itemId: true,
          userId: true,
          claimantName: true,
          claimantContact: true,
          proofDescription: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      return res.json(claims.map((claim) => ({
        id: claim.id,
        item_id: claim.itemId,
        item_title: item.title,
        user_id: claim.userId,
        claimant_name: claim.claimantName,
        claimant_contact: claim.claimantContact,
        proof_description: claim.proofDescription,
        status: claim.status,
        created_at: claim.createdAt,
        updated_at: claim.updatedAt,
      })));
    } catch (error) {
      return next(error);
    }
  });

  router.get("/:item_id", optionalAuthenticate, async (req, res, next) => {
    try {
      const id = parseItemId(req.params.item_id);
      const item = await prisma.item.findUnique({
        where: { id },
        select: { ...ITEM_DETAIL_SELECT, userId: true, _count: { select: { claims: true } } },
      });
      if (!item) throw new HttpError(404, `Item with ID ${id} not found`);

      const isAdmin = req.currentUser?.role === "admin";
      const isOwner = req.currentUser?.id === item.userId;
      if (!item.isApproved && !isAdmin && !isOwner) {
        // Hide the existence of unapproved items from other users.
        throw new HttpError(404, `Item with ID ${id} not found`);
      }

      if (isAdmin || isOwner) {
        const privateFields = await prisma.item.findUnique({
          where: { id },
          select: { contactInfo: true },
        });
        item.contactInfo = privateFields?.contactInfo ?? null;
      }
      return res.json(toItemResponse(item, { includePrivate: isAdmin || isOwner }));
    } catch (error) {
      return next(error);
    }
  });

  router.post("/", authenticate, async (req, res, next) => {
    try {
      const data = validateCreateItem(req.body);
      const item = await prisma.item.create({
        data: {
          ...data,
          userId: req.currentUser.id,
          isApproved: true,
        },
        select: { ...ITEM_DETAIL_SELECT, contactInfo: true, userId: true, _count: { select: { claims: true } } },
      });
      return res.status(201).json(toItemResponse(item, { includePrivate: true }));
    } catch (error) {
      return next(error);
    }
  });

  router.patch("/:item_id", authenticate, async (req, res, next) => {
    try {
      const id = parseItemId(req.params.item_id);
      const data = validateItemUpdate(req.body);
      const item = await prisma.item.findUnique({
        where: { id },
        select: { ...ITEM_DETAIL_SELECT, userId: true },
      });
      if (!item) throw new HttpError(404, `Item with ID ${id} not found`);

      const isAdmin = req.currentUser.role === "admin";
      if (!isAdmin && item.userId !== req.currentUser.id) {
        throw new HttpError(403, "You may only update your own items");
      }
      if (!isAdmin && (Object.hasOwn(data, "status") || Object.hasOwn(data, "isApproved"))) {
        throw new HttpError(403, "Only administrators may change item status or approval");
      }

      const updated = await prisma.item.update({
        where: { id },
        data,
        select: { ...ITEM_DETAIL_SELECT, contactInfo: true, userId: true, _count: { select: { claims: true } } },
      });
      return res.json(toItemResponse(updated, { includePrivate: true }));
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = {
  createItemsRouter,
  createUploadParser,
  parseFilters,
  parseItemId,
  toItemResponse,
  validateCreateItem,
  validateItemUpdate,
};
