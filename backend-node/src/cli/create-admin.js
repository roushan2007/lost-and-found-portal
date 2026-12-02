#!/usr/bin/env node
const readline = require("node:readline/promises");
const { stdin, stdout } = require("node:process");
const { Prisma } = require("@prisma/client");
const { prisma } = require("../config/prisma");
const { hashPassword } = require("../security/password");
const { isValidEmail, normalizeEmail } = require("../routes/auth");
const { stringLength } = require("../utils/validation");

function askHidden(prompt, input = stdin, output = stdout) {
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    return Promise.reject(new Error("Admin password entry requires an interactive terminal"));
  }

  output.write(prompt);
  input.setRawMode(true);
  input.resume();
  input.setEncoding("utf8");

  return new Promise((resolve, reject) => {
    let value = "";
    const cleanup = () => {
      input.removeListener("data", onData);
      input.setRawMode(false);
      output.write("\r\n");
    };
    const onData = (chunk) => {
      for (const character of chunk) {
        if (character === "\u0003") {
          cleanup();
          reject(new Error("Admin setup cancelled"));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          resolve(value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = Array.from(value).slice(0, -1).join("");
        } else {
          value += character;
        }
      }
    };
    input.on("data", onData);
  });
}

async function createInitialAdmin({ client = prisma, input = stdin, output = stdout, readPassword = askHidden } = {}) {
  const rl = readline.createInterface({ input, output });
  try {
    const administratorExists = await client.user.findFirst({
      where: { role: "admin" },
      select: { id: true },
    });
    if (administratorExists) {
      output.write("An administrator already exists; bootstrap creation is disabled.\n");
      return 1;
    }

    const fullName = (await rl.question("Administrator full name: ")).trim();
    if (stringLength(fullName) < 2 || stringLength(fullName) > 100) {
      output.write("Full name must contain between 2 and 100 characters.\n");
      return 1;
    }

    const email = normalizeEmail(await rl.question("Administrator email: "));
    if (!isValidEmail(email)) {
      output.write("Enter a valid email address.\n");
      return 1;
    }

    const existingAccount = await client.$queryRaw`
      SELECT id FROM public.users
      WHERE lower(trim(email)) = lower(trim(${email}))
      LIMIT 1
    `;
    if (existingAccount.length) {
      output.write("An account already uses that email. No account was changed.\n");
      return 1;
    }

    rl.close();
    const password = await readPassword("Administrator password (12 to 128 characters): ");
    if (stringLength(password) < 12 || stringLength(password) > 128) {
      output.write("Password must contain between 12 and 128 characters.\n");
      return 1;
    }

    await client.$transaction(async (tx) => {
      const admin = await tx.user.findFirst({ where: { role: "admin" }, select: { id: true } });
      if (admin) throw new Error("ADMIN_ALREADY_EXISTS");
      await tx.user.create({
        data: {
          email,
          fullName,
          hashedPassword: await hashPassword(password),
          role: "admin",
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    output.write("Administrator account created.\n");
    return 0;
  } catch (error) {
    if (error?.code === "P2002") {
      output.write("The email already exists. No account was changed.\n");
      return 1;
    }
    if (error?.message === "ADMIN_ALREADY_EXISTS" || error?.code === "P2034") {
      output.write("An administrator already exists; bootstrap creation is disabled.\n");
      return 1;
    }
    throw error;
  } finally {
    rl.close();
  }
}

if (require.main === module) {
  createInitialAdmin()
    .then(async (code) => {
      await prisma.$disconnect();
      process.exitCode = code;
    })
    .catch(async () => {
      stdout.write("Administrator setup failed. No credentials were displayed.\n");
      await prisma.$disconnect();
      process.exitCode = 1;
    });
}

module.exports = { createInitialAdmin, askHidden };
