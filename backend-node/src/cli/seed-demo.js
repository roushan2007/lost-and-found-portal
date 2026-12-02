#!/usr/bin/env node
"use strict";

const crypto = require("node:crypto");
const path = require("node:path");

const EXPECTED_BRANCH_ID = "br-noisy-night-be62au5l";
// Fingerprint of the pooled endpoint confirmed against the explicit branch ID
// above. It pins repeat runs without storing or printing a database URL.
const EXPECTED_POOLED_HOST_SHA256 = "6a38fdf607afedff4ee85d2ef7334abc12416f3e3ed4c4674397340f63a9af86";
const DEMO_STUDENTS = Object.freeze([
  { email: "demo.student1@example.com", fullName: "Demo Student One" },
  { email: "demo.student2@example.com", fullName: "Demo Student Two" },
  { email: "demo.student3@example.com", fullName: "Demo Student Three" },
]);

function makeDemoItems(now = new Date()) {
  const records = [
    ["Lost navy laptop sleeve", "A navy padded sleeve was left near the library study tables.", "Accessories", "lost", "Main Library, second floor", 1, 1],
    ["Found blue umbrella", "A compact blue umbrella was found beside the student center entrance.", "Other", "found", "Student Center, north entrance", 2, 2],
    ["Lost campus ID card", "A campus ID card in a clear holder went missing after class.", "ID Card", "lost", "Science Building, room 204", 3, 3],
    ["Found silver keychain", "A small silver keychain with two keys was found on a bench.", "Keys", "found", "North Quad, west bench", 1, 4],
    ["Lost calculus notebook", "A spiral calculus notebook with handwritten lecture notes is missing.", "Books", "lost", "Engineering Hall, lecture room 3", 2, 5],
    ["Found grey hoodie", "A grey hooded sweatshirt was found in the recreation center lobby.", "Clothing", "found", "Recreation Center, front desk", 3, 6],
    ["Lost wireless earbuds case", "A black wireless earbuds case was misplaced after a study session.", "Electronics", "lost", "Student Center, second-floor lounge", 1, 7],
    ["Found green canvas tote", "A green canvas tote bag was found hanging on a classroom chair.", "Accessories", "found", "Arts Building, studio 12", 2, 8],
    ["Lost round-frame glasses", "Round-frame glasses in a dark case were lost between afternoon classes.", "Accessories", "lost", "West Campus, walkway near the garden", 3, 9],
    ["Found USB flash drive", "A small silver USB flash drive was found near a computer workstation.", "Electronics", "found", "Computer Lab, room 108", 1, 10],
    ["Lost scientific calculator", "A scientific calculator with a dark cover is missing from a lecture room.", "Electronics", "lost", "Mathematics Building, room 16", 2, 11],
    ["Found paperback novel", "A paperback novel was found on a table in the campus cafe.", "Books", "found", "Campus Cafe, window seating", 3, 12],
  ];

  return records.map(([title, text, category, status, location, student, ageDays], index) => {
    const key = `LFP-DEMO-8A-I${String(index + 1).padStart(2, "0")}`;
    const eventDate = new Date(now.getTime() - ageDays * 24 * 60 * 60 * 1000);
    return {
      key,
      title,
      description: `${text} Demonstration record ${key}.`,
      category,
      status,
      location,
      dateEvent: eventDate.toISOString().slice(0, 10),
      imageUrl: null,
      contactInfo: `demo.student${student}@example.com`,
      studentIndex: student - 1,
      isApproved: true,
      createdAt: eventDate,
      updatedAt: eventDate,
    };
  });
}

function makeDemoClaims() {
  return [
    { key: "LFP-DEMO-8A-C01", itemKey: "LFP-DEMO-8A-I02", studentIndex: 0, proof: "The umbrella has a small initials tag beneath the handle." },
    { key: "LFP-DEMO-8A-C02", itemKey: "LFP-DEMO-8A-I04", studentIndex: 1, proof: "I can identify the key shapes and the small blue fob." },
    { key: "LFP-DEMO-8A-C03", itemKey: "LFP-DEMO-8A-I08", studentIndex: 2, proof: "There is a stitched name label inside the tote bag." },
    { key: "LFP-DEMO-8A-C04", itemKey: "LFP-DEMO-8A-I12", studentIndex: 0, proof: "I can describe the bookmark and notes inside the novel." },
  ];
}

function hostFingerprint(hostname) {
  return crypto.createHash("sha256").update(hostname).digest("hex");
}

function normalizeHostname(hostname) {
  return hostname.replace(/-pooler(?=\.)/, "");
}

function fingerprintRows(rows) {
  return new Map(rows.map((row) => [row.id, row.fingerprint]));
}

async function serializableSeedTransaction(prisma, operation, attempts = 3) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await prisma.$transaction(operation, {
        isolationLevel: "Serializable",
        maxWait: 10_000,
        timeout: 30_000,
      });
    } catch (error) {
      if (error?.code !== "P2034" || attempt === attempts) throw error;
    }
  }
  throw new Error("DEMO_SEED_TRANSACTION_FAILED");
}

async function snapshotExistingRows(tx) {
  const tables = ["users", "user_sessions", "items", "claims"];
  const snapshots = {};
  for (const table of tables) {
    // PostgreSQL computes each fingerprint server-side; credential and claim
    // fields are not returned to the CLI or printed.
    const rows = await tx.$queryRawUnsafe(
      `SELECT id, md5(row_to_json(existing_row)::text)::text AS fingerprint FROM public."${table}" AS existing_row ORDER BY id`,
    );
    snapshots[table] = fingerprintRows(rows);
  }
  return snapshots;
}

async function assertExistingRowsUnchanged(tx, snapshots) {
  for (const [table, before] of Object.entries(snapshots)) {
    const rows = await tx.$queryRawUnsafe(
      `SELECT id, md5(row_to_json(existing_row)::text)::text AS fingerprint FROM public."${table}" AS existing_row ORDER BY id`,
    );
    const after = fingerprintRows(rows);
    for (const [id, fingerprint] of before) {
      if (after.get(id) !== fingerprint) {
        throw new Error("EXISTING_RECORD_CHANGED");
      }
    }
  }
}

async function assertNoBrokenRelationships(tx) {
  const checks = [
    ["user_sessions", "user_id", "users"],
    ["items", "user_id", "users"],
    ["claims", "item_id", "items"],
    ["claims", "user_id", "users"],
  ];
  for (const [child, foreignKey, parent] of checks) {
    const nullable = foreignKey === "user_id" && (child === "items" || child === "claims");
    const nullClause = nullable ? ` AND child."${foreignKey}" IS NOT NULL` : "";
    const result = await tx.$queryRawUnsafe(
      `SELECT count(*)::int AS count FROM public."${child}" AS child LEFT JOIN public."${parent}" AS parent ON parent.id = child."${foreignKey}" WHERE parent.id IS NULL${nullClause}`,
    );
    if (result[0].count !== 0) throw new Error("BROKEN_RELATIONSHIP");
  }
}

async function prepareSeedData() {
  const { hashPassword } = require("../security/password");
  const passwordByEmail = new Map();
  const hashByEmail = new Map();
  for (const student of DEMO_STUDENTS) {
    const password = crypto.randomBytes(24).toString("base64url");
    passwordByEmail.set(student.email, password);
    hashByEmail.set(student.email, await hashPassword(password));
  }
  return { passwordByEmail, hashByEmail, students: DEMO_STUDENTS, items: makeDemoItems() };
}

async function runDemoSeed({ client } = {}) {
  if (process.env.NODE_ENV !== "development") {
    throw new Error("Set NODE_ENV=development before running the demo seed.");
  }

  const projectRoot = path.resolve(__dirname, "../../../");
  const { loadEnvironment } = require("../config/environment");
  const environment = loadEnvironment({ projectRoot });
  if (environment.mode !== "development" || path.basename(environment.filePath) !== ".env.development.local") {
    throw new Error("The demo seed requires .env.development.local.");
  }

  const pooledUrl = new URL(process.env.DATABASE_URL);
  const directUrl = new URL(process.env.DATABASE_URL_UNPOOLED);
  if (hostFingerprint(pooledUrl.hostname) !== EXPECTED_POOLED_HOST_SHA256
    || normalizeHostname(pooledUrl.hostname) !== normalizeHostname(directUrl.hostname)) {
    throw new Error("The selected database is not the verified development branch.");
  }

  const dotenv = require("dotenv");
  const fs = require("node:fs");
  const productionConfig = dotenv.parse(fs.readFileSync(path.join(projectRoot, ".env.local")));
  const productionHosts = [productionConfig.DATABASE_URL, productionConfig.DATABASE_URL_UNPOOLED]
    .filter(Boolean)
    .map((value) => new URL(value).hostname);
  if ([pooledUrl.hostname, directUrl.hostname].some((host) => productionHosts.includes(host))) {
    throw new Error("The selected development endpoint overlaps production.");
  }

  const { prisma: defaultClient } = require("../config/prisma");
  const db = client || defaultClient;
  const data = await prepareSeedData();
  const items = data.items;
  const claims = makeDemoClaims();

  const result = await serializableSeedTransaction(db, async (tx) => {
    const beforeCounts = {
      users: await tx.user.count(),
      user_sessions: await tx.userSession.count(),
      items: await tx.item.count(),
      claims: await tx.claim.count(),
    };
    const snapshots = await snapshotExistingRows(tx);
    const adminEmail = await tx.user.findMany({
      where: { email: "testadmin@example.com" },
      select: { id: true, role: true, fullName: true },
    });
    if (adminEmail.length !== 1 || adminEmail[0].role !== "admin" || adminEmail[0].fullName !== "Test Administrator") {
      throw new Error("EXPECTED_ADMIN_NOT_FOUND");
    }

    const existingUsers = await tx.user.findMany({ select: { id: true, email: true, fullName: true, role: true } });
    const userByEmail = new Map(existingUsers.map((user) => [user.email.trim().toLowerCase(), user]));
    const students = [];
    const createdCredentials = [];
    let createdUsers = 0;
    for (const student of data.students) {
      const existing = userByEmail.get(student.email.toLowerCase());
      if (existing) {
        if (existing.role !== "user" || existing.fullName !== student.fullName) {
          throw new Error("UNEXPECTED_DEMO_EMAIL_COLLISION");
        }
        students.push(existing);
        continue;
      }

      const created = await tx.user.create({
        data: {
          email: student.email,
          fullName: student.fullName,
          hashedPassword: data.hashByEmail.get(student.email),
          role: "user",
        },
        select: { id: true, email: true, fullName: true, role: true },
      });
      students.push(created);
      userByEmail.set(student.email.toLowerCase(), created);
      createdUsers += 1;
      createdCredentials.push({ email: student.email, password: data.passwordByEmail.get(student.email) });
    }

    const itemIdsByKey = new Map();
    let createdItems = 0;
    for (const item of items) {
      const found = await tx.item.findMany({
        where: { description: { contains: `Demonstration record ${item.key}.` } },
        select: { id: true, userId: true },
      });
      if (found.length > 1) throw new Error("DUPLICATE_DEMO_ITEM_MARKER");
      if (found.length === 1) {
        const expectedOwner = students[item.studentIndex].id;
        if (found[0].userId !== expectedOwner) throw new Error("DEMO_ITEM_RELATIONSHIP_MISMATCH");
        itemIdsByKey.set(item.key, found[0].id);
        continue;
      }

      const titleCollision = await tx.item.findFirst({ where: { title: item.title }, select: { id: true } });
      if (titleCollision) throw new Error("UNEXPECTED_DEMO_ITEM_TITLE_COLLISION");
      const created = await tx.item.create({
        data: {
          title: item.title,
          description: item.description,
          category: item.category,
          status: item.status,
          location: item.location,
          dateEvent: item.dateEvent,
          imageUrl: null,
          contactInfo: item.contactInfo,
          userId: students[item.studentIndex].id,
          isApproved: item.isApproved,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
        },
        select: { id: true },
      });
      itemIdsByKey.set(item.key, created.id);
      createdItems += 1;
    }

    let createdClaims = 0;
    for (const claim of claims) {
      const marker = `Demonstration claim ${claim.key}.`;
      const found = await tx.claim.findMany({
        where: { proofDescription: { contains: marker } },
        select: { id: true, itemId: true, userId: true },
      });
      if (found.length > 1) throw new Error("DUPLICATE_DEMO_CLAIM_MARKER");
      const itemId = itemIdsByKey.get(claim.itemKey);
      const student = students[claim.studentIndex];
      if (!itemId || !student) throw new Error("DEMO_CLAIM_RELATIONSHIP_MISSING");
      if (found.length === 1) {
        if (found[0].itemId !== itemId || found[0].userId !== student.id) {
          throw new Error("DEMO_CLAIM_RELATIONSHIP_MISMATCH");
        }
        continue;
      }

      const item = await tx.item.findUnique({ where: { id: itemId }, select: { status: true } });
      if (!item || item.status !== "found") throw new Error("DEMO_CLAIM_TARGET_NOT_FOUND_STATUS");
      await tx.claim.create({
        data: {
          itemId,
          userId: student.id,
          claimantName: student.fullName,
          claimantContact: `555-02${String(claim.studentIndex + 1).padStart(2, "0")}`,
          proofDescription: `${claim.proof} Demonstration claim ${claim.key}.`,
          status: "pending",
          previousItemStatus: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      createdClaims += 1;
    }

    const afterCounts = {
      users: await tx.user.count(),
      user_sessions: await tx.userSession.count(),
      items: await tx.item.count(),
      claims: await tx.claim.count(),
    };
    const expectedCounts = {
      users: beforeCounts.users + createdUsers,
      user_sessions: beforeCounts.user_sessions,
      items: beforeCounts.items + createdItems,
      claims: beforeCounts.claims + createdClaims,
    };
    if (JSON.stringify(afterCounts) !== JSON.stringify(expectedCounts)) throw new Error("UNEXPECTED_ROW_COUNT_CHANGE");
    await assertNoBrokenRelationships(tx);
    await assertExistingRowsUnchanged(tx, snapshots);

    const adminAfter = await tx.user.findUnique({ where: { id: adminEmail[0].id }, select: { role: true, fullName: true } });
    if (!adminAfter || adminAfter.role !== "admin" || adminAfter.fullName !== "Test Administrator") {
      throw new Error("EXISTING_ADMIN_CHANGED");
    }

    return {
      beforeCounts,
      afterCounts,
      createdUsers,
      skippedUsers: data.students.length - createdUsers,
      createdItems,
      skippedItems: items.length - createdItems,
      createdClaims,
      skippedClaims: claims.length - createdClaims,
      existingRowsUnchanged: true,
      adminPreserved: true,
      createdCredentials,
    };
  });

  process.stdout.write(`Demo records added to verified Neon development branch ${EXPECTED_BRANCH_ID}.\n`);
  process.stdout.write(`Users added: ${result.createdUsers}; existing demo users skipped: ${result.skippedUsers}.\n`);
  process.stdout.write(`Items added: ${result.createdItems}; existing demo items skipped: ${result.skippedItems}.\n`);
  process.stdout.write(`Claims added: ${result.createdClaims}; existing demo claims skipped: ${result.skippedClaims}.\n`);
  process.stdout.write(`Final row counts: ${JSON.stringify(result.afterCounts)}. Existing records unchanged: yes. Admin preserved: yes.\n`);
  if (result.createdCredentials.length) {
    process.stdout.write("New student login credentials (save these; passwords are shown only once):\n");
    for (const credential of result.createdCredentials) {
      process.stdout.write(`${credential.email}  ${credential.password}\n`);
    }
  } else {
    process.stdout.write("No new passwords were generated; all demo accounts already existed.\n");
  }
  return result;
}

async function main() {
  if (process.env.NODE_ENV !== "development") {
    process.stderr.write("Demo seed stopped: run the development-only seed command.\n");
    process.exitCode = 1;
    return;
  }
  try {
    await runDemoSeed();
  } catch (error) {
    const safeCodes = new Set(["P2002", "P2024", "P2028", "P2034", "P2010"]);
    const reason = safeCodes.has(error?.code) ? ` (${error.code})` : "";
    process.stderr.write(`Demo seed failed safely${reason}. No credentials or database details were displayed.\n`);
    process.exitCode = 1;
  } finally {
    try {
      const { prisma } = require("../config/prisma");
      await prisma?.$disconnect();
    } catch {
      // Keep failure output free of connection details.
    }
  }
}

if (require.main === module) main();

module.exports = { EXPECTED_BRANCH_ID, makeDemoItems, makeDemoClaims, runDemoSeed, main };
