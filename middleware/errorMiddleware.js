/**
 * Custom application error class carrying an HTTP status code and optional validation details.
 */
class AppError extends Error {
  constructor(statusCode, message, errors = null) {
    super(message);
    this.statusCode = statusCode;
    this.errors = errors;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * Wraps async Express route handlers so rejected promises flow to the centralized errorHandler.
 */
function asyncHandler(fn) {
  return function wrappedRoute(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/**
 * Safe request logger middleware (never logs request body passwords or Authorization JWTs).
 */
function requestLogger(req, res, next) {
  const startTime = Date.now();

  res.on('finish', () => {
    const durationMs = Date.now() - startTime;
    const timestamp = new Date().toISOString();
    console.log(
      `[${timestamp}] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${durationMs}ms)`
    );
  });

  next();
}

/**
 * Middleware for unmatched routes (returns 404 Not Found).
 */
function notFoundHandler(req, res, next) {
  next(new AppError(404, `Endpoint not found: ${req.method} ${req.originalUrl}`));
}

/**
 * Centralized error-handling middleware translating operational, Mongoose, MongoDB,
 * JWT, and SQLite errors into consistent HTTP status codes and JSON responses.
 */
function errorHandler(err, req, res, _next) {
  if (res.headersSent) {
    return;
  }

  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal Server Error';
  let errors = err.errors || null;

  // Malformed JSON payload in request body
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    statusCode = 400;
    message = 'Invalid JSON payload in request body.';
  }
  // Mongoose validation error
  else if (err.name === 'ValidationError') {
    statusCode = 400;
    message = 'Validation failed.';
    errors = Object.values(err.errors).map((item) => item.message);
  }
  // Mongoose invalid ObjectId cast
  else if (err.name === 'CastError') {
    statusCode = 400;
    message = `Invalid value for parameter '${err.path}'.`;
  }
  // MongoDB duplicate key (e.g., duplicate email)
  else if (err.code === 11000) {
    statusCode = 409;
    const duplicateField = err.keyPattern ? Object.keys(err.keyPattern)[0] : 'field';
    message =
      duplicateField === 'email'
        ? 'An account with this email already exists.'
        : `Duplicate value for ${duplicateField}.`;
  }
  // JWT errors
  else if (err.name === 'JsonWebTokenError') {
    statusCode = 401;
    message = 'Invalid authentication token.';
  } else if (err.name === 'TokenExpiredError') {
    statusCode = 401;
    message = 'Authentication token has expired. Please log in again.';
  }
  // SQLite constraint errors
  else if (err.code === 'SQLITE_CONSTRAINT') {
    statusCode = 400;
    message = 'Database constraint violation while recording activity.';
  }

  // Log server-side error safely without exposing secrets or tokens
  if (statusCode >= 500) {
    console.error(`[ERROR ${statusCode}] ${req.method} ${req.originalUrl}:`, err.message);
  }

  const responseBody = {
    success: false,
    message
  };

  if (errors && Array.isArray(errors) && errors.length > 0) {
    responseBody.errors = errors;
  }

  res.status(statusCode).json(responseBody);
}

module.exports = {
  AppError,
  asyncHandler,
  requestLogger,
  notFoundHandler,
  errorHandler
};
