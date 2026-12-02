function notFoundHandler(req, res, next) {
  const error = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
  error.status = 404;
  next(error);
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  const statusCode = Number.isInteger(error.status) && error.status >= 400 && error.status < 600
    ? error.status
    : 500;
  const detail = statusCode < 500 ? (error.detail || error.message) : "Internal server error";

  if (statusCode >= 500) {
    // Avoid logging request bodies, hashes, tokens, or connection details.
    console.error("Request failed:", { name: error.name, code: error.code });
  }

  return res.status(statusCode).json({
    detail,
  });
}

module.exports = { notFoundHandler, errorHandler };
