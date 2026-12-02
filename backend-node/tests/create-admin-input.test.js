const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const test = require("node:test");
const { Prisma } = require("@prisma/client");
const { askHidden, createInitialAdmin } = require("../src/cli/create-admin");

class FakeTtyInput extends EventEmitter {
  constructor() {
    super();
    this.isTTY = true;
    this.rawModes = [];
  }

  setRawMode(enabled) {
    this.rawModes.push(enabled);
  }

  resume() {}

  setEncoding() {}
}

function makeOutput(onWrite) {
  return {
    text: "",
    write(value) {
      this.text += value;
      onWrite?.(value);
    },
  };
}

test("one hidden password prompt handles split Windows CRLF without echo", async () => {
  const input = new FakeTtyInput();
  const output = makeOutput();
  const password = randomBytes(20).toString("hex");

  const passwordPrompt = askHidden("Administrator password: ", input, output);
  input.emit("data", `${password}\r`);
  assert.equal(await passwordPrompt, password);

  // PowerShell may deliver the CRLF tail after the prompt has completed.
  input.emit("data", "\n");

  assert.deepEqual(input.rawModes, [true, false]);
  assert.equal(output.text.includes(password), false);
});

test("admin creation requests one password and preserves role and Argon2id hashing", async () => {
  const password = randomBytes(20).toString("hex");
  const input = new PassThrough();
  const output = makeOutput((value) => {
    if (value === "Administrator full name: ") {
      setImmediate(() => input.write("Test Administrator\n"));
    } else if (value === "Administrator email: ") {
      setImmediate(() => input.write("test-admin@example.test\n"));
    }
  });
  const createdUsers = [];
  const passwordPrompts = [];
  const transactionOptions = [];
  const tx = {
    user: {
      async findFirst() { return null; },
      async create({ data }) { createdUsers.push(data); },
    },
  };
  const client = {
    user: { async findFirst() { return null; } },
    async $queryRaw() { return []; },
    async $transaction(callback, options) {
      transactionOptions.push(options);
      return callback(tx);
    },
  };

  const result = await createInitialAdmin({
    client,
    input,
    output,
    async readPassword(prompt) {
      passwordPrompts.push(prompt);
      return password;
    },
  });
  input.end();

  assert.equal(result, 0);
  assert.equal(passwordPrompts.length, 1);
  assert.match(passwordPrompts[0], /Administrator password/);
  assert.equal(createdUsers.length, 1);
  assert.equal(createdUsers[0].role, "admin");
  assert.match(createdUsers[0].hashedPassword, /^\$argon2id\$/);
  assert.equal(output.text.includes(password), false);
  assert.deepEqual(transactionOptions, [{ isolationLevel: Prisma.TransactionIsolationLevel.Serializable }]);
});
