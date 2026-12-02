const fs = require("node:fs/promises");
const path = require("node:path");
const { HttpError } = require("../utils/httpError");

const EXTENSION_FORMATS = Object.freeze({
  ".jpg": "jpeg",
  ".jpeg": "jpeg",
  ".png": "png",
  ".webp": "webp",
  ".gif": "gif",
});

function detectImageFormat(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpeg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (buffer.length >= 6 && ["GIF87a", "GIF89a"].includes(buffer.subarray(0, 6).toString("ascii"))) return "gif";
  if (buffer.length >= 12
    && buffer.subarray(0, 4).toString("ascii") === "RIFF"
    && buffer.subarray(8, 12).toString("ascii") === "WEBP") return "webp";
  return null;
}

function validateUpload(file) {
  const originalName = file?.originalname;
  if (typeof originalName !== "string" || !originalName || /[\\/\0\r\n]/.test(originalName)
    || path.basename(originalName) !== originalName || path.win32.basename(originalName) !== originalName) {
    throw new HttpError(400, "Invalid image filename");
  }

  const extension = path.extname(originalName).toLowerCase();
  const expectedFormat = EXTENSION_FORMATS[extension];
  if (!expectedFormat) {
    throw new HttpError(400, "Unsupported image extension. Allowed extensions: .jpg, .jpeg, .png, .webp, .gif");
  }

  const actualFormat = detectImageFormat(file.buffer);
  if (!actualFormat || actualFormat !== expectedFormat) {
    throw new HttpError(400, "Image content does not match its filename extension");
  }
  return extension;
}

async function saveImage({ file, extension, uploadDir, idFactory }) {
  await fs.mkdir(uploadDir, { recursive: true });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const generatedId = idFactory().replaceAll("-", "").toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(generatedId)) {
      throw new Error("Upload filename generator returned an invalid identifier");
    }
    const filename = `${generatedId}${extension}`;
    const destination = path.join(uploadDir, filename);
    try {
      const handle = await fs.open(destination, "wx", 0o600);
      try {
        await handle.writeFile(file.buffer);
      } catch (error) {
        await handle.close();
        await fs.unlink(destination).catch(() => {});
        throw error;
      }
      await handle.close();
      return filename;
    } catch (error) {
      if (error.code === "EEXIST") continue;
      throw error;
    }
  }
  throw new HttpError(409, "Could not allocate a unique image filename; please retry");
}

module.exports = { detectImageFormat, validateUpload, saveImage };
