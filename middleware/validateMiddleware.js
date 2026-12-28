const mongoose = require('mongoose');
const { AppError } = require('./errorMiddleware');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_SORT_FIELDS = ['name', 'email', 'role', 'createdAt', 'updatedAt'];
const ALLOWED_ROLES = ['user', 'admin'];

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Validates POST /signup request payload.
 * Prevents users from assigning themselves the admin role during registration.
 */
function validateSignup(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return next(new AppError(400, 'Request body must be a JSON object.'));
  }

  // Prevent privilege escalation during registration
  if (body.role !== undefined && body.role !== 'user') {
    return next(
      new AppError(403, 'Users cannot assign themselves an admin or custom role during registration.')
    );
  }

  const errors = [];

  if (!isNonEmptyString(body.name)) {
    errors.push('Name is required.');
  } else if (body.name.trim().length < 2 || body.name.trim().length > 100) {
    errors.push('Name must be between 2 and 100 characters.');
  }

  if (!isNonEmptyString(body.email)) {
    errors.push('Email is required.');
  } else if (!EMAIL_REGEX.test(body.email.trim())) {
    errors.push('Email must be a valid email address.');
  }

  if (typeof body.password !== 'string' || body.password.length === 0) {
    errors.push('Password is required.');
  } else if (body.password.length < 6 || body.password.length > 128) {
    errors.push('Password must be between 6 and 128 characters.');
  }

  if (errors.length > 0) {
    return next(new AppError(400, 'Validation failed.', errors));
  }

  return next();
}

/**
 * Validates POST /login request payload.
 */
function validateLogin(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return next(new AppError(400, 'Request body must be a JSON object.'));
  }

  const errors = [];

  if (!isNonEmptyString(body.email)) {
    errors.push('Email is required.');
  } else if (!EMAIL_REGEX.test(body.email.trim())) {
    errors.push('Email must be a valid email address.');
  }

  if (typeof body.password !== 'string' || body.password.length === 0) {
    errors.push('Password is required.');
  }

  if (errors.length > 0) {
    return next(new AppError(400, 'Validation failed.', errors));
  }

  return next();
}

/**
 * Validates PATCH /users/me profile update payload.
 */
function validateProfileUpdate(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return next(new AppError(400, 'Request body must be a JSON object.'));
  }

  if (body.role !== undefined) {
    return next(new AppError(403, 'Users cannot change their own role.'));
  }

  const allowedFields = ['name', 'email', 'password'];
  const providedKeys = Object.keys(body);
  const unknownKeys = providedKeys.filter((key) => !allowedFields.includes(key));

  if (unknownKeys.length > 0) {
    return next(
      new AppError(400, `Unsupported update field(s): ${unknownKeys.join(', ')}.`)
    );
  }

  const hasUpdatableField = allowedFields.some((field) => body[field] !== undefined);
  if (!hasUpdatableField) {
    return next(
      new AppError(400, 'Provide at least one field to update: name, email, or password.')
    );
  }

  const errors = [];

  if (body.name !== undefined) {
    if (!isNonEmptyString(body.name)) {
      errors.push('Name must be a non-empty string.');
    } else if (body.name.trim().length < 2 || body.name.trim().length > 100) {
      errors.push('Name must be between 2 and 100 characters.');
    }
  }

  if (body.email !== undefined) {
    if (!isNonEmptyString(body.email) || !EMAIL_REGEX.test(body.email.trim())) {
      errors.push('Email must be a valid email address.');
    }
  }

  if (body.password !== undefined) {
    if (typeof body.password !== 'string' || body.password.length < 6 || body.password.length > 128) {
      errors.push('Password must be between 6 and 128 characters.');
    }
  }

  if (errors.length > 0) {
    return next(new AppError(400, 'Validation failed.', errors));
  }

  return next();
}

/**
 * Validates that a route parameter is a valid MongoDB ObjectId.
 */
function validateObjectIdParam(paramName = 'id') {
  return function objectIdGuard(req, res, next) {
    const value = req.params[paramName];
    if (!mongoose.Types.ObjectId.isValid(value)) {
      return next(new AppError(400, `Invalid user ID format: '${value}'.`));
    }
    return next();
  };
}

/**
 * Validates query parameters for GET /admin/users.
 */
function validateAdminUsersQuery(req, res, next) {
  const { role, sortBy, order, page, limit } = req.query;
  const errors = [];

  if (role !== undefined && !ALLOWED_ROLES.includes(String(role).toLowerCase())) {
    errors.push(`Invalid role filter '${role}'. Allowed values: user, admin.`);
  }

  if (sortBy !== undefined && !ALLOWED_SORT_FIELDS.includes(String(sortBy))) {
    errors.push(
      `Invalid sortBy field '${sortBy}'. Allowed values: ${ALLOWED_SORT_FIELDS.join(', ')}.`
    );
  }

  if (order !== undefined && !['asc', 'desc'].includes(String(order).toLowerCase())) {
    errors.push(`Invalid sort order '${order}'. Allowed values: asc, desc.`);
  }

  if (page !== undefined) {
    const parsedPage = Number(page);
    if (!Number.isInteger(parsedPage) || parsedPage < 1) {
      errors.push('Query parameter "page" must be a positive integer.');
    }
  }

  if (limit !== undefined) {
    const parsedLimit = Number(limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
      errors.push('Query parameter "limit" must be an integer between 1 and 100.');
    }
  }

  if (errors.length > 0) {
    return next(new AppError(400, 'Invalid query parameters.', errors));
  }

  return next();
}

/**
 * Validates query parameters for GET /admin/audit and GET /admin/audit/export.
 */
function validateAuditQuery(req, res, next) {
  const { category, limit } = req.query;
  const errors = [];
  const allowedCategories = ['AUTH', 'PROFILE', 'ADMIN', 'SYSTEM'];

  if (
    category !== undefined &&
    !allowedCategories.includes(String(category).toUpperCase())
  ) {
    errors.push(
      `Invalid category '${category}'. Allowed values: ${allowedCategories.join(', ')}.`
    );
  }

  if (limit !== undefined) {
    const parsedLimit = Number(limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 1000) {
      errors.push('Query parameter "limit" must be an integer between 1 and 1000.');
    }
  }

  if (errors.length > 0) {
    return next(new AppError(400, 'Invalid audit query parameters.', errors));
  }

  return next();
}

/**
 * Validates PATCH /admin/users/:id payload (admin updating another user's name, email, role, or password).
 */
function validateAdminUserUpdate(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return next(new AppError(400, 'Request body must be a JSON object.'));
  }

  const allowedFields = ['name', 'email', 'role', 'password'];
  const providedKeys = Object.keys(body);
  const unknownKeys = providedKeys.filter((key) => !allowedFields.includes(key));

  if (unknownKeys.length > 0) {
    return next(
      new AppError(400, `Unsupported update field(s): ${unknownKeys.join(', ')}.`)
    );
  }

  const hasUpdatableField = allowedFields.some((field) => body[field] !== undefined);
  if (!hasUpdatableField) {
    return next(
      new AppError(
        400,
        'Provide at least one field to update: name, email, role, or password.'
      )
    );
  }

  const errors = [];

  if (body.name !== undefined) {
    if (!isNonEmptyString(body.name)) {
      errors.push('Name must be a non-empty string.');
    } else if (body.name.trim().length < 2 || body.name.trim().length > 100) {
      errors.push('Name must be between 2 and 100 characters.');
    }
  }

  if (body.email !== undefined) {
    if (!isNonEmptyString(body.email) || !EMAIL_REGEX.test(body.email.trim())) {
      errors.push('Email must be a valid email address.');
    }
  }

  if (body.role !== undefined) {
    if (!ALLOWED_ROLES.includes(String(body.role).toLowerCase())) {
      errors.push('Role must be either "user" or "admin".');
    }
  }

  if (body.password !== undefined) {
    if (
      typeof body.password !== 'string' ||
      body.password.length < 6 ||
      body.password.length > 128
    ) {
      errors.push('Password must be between 6 and 128 characters.');
    }
  }

  if (errors.length > 0) {
    return next(new AppError(400, 'Validation failed.', errors));
  }

  return next();
}

module.exports = {
  validateSignup,
  validateLogin,
  validateProfileUpdate,
  validateAdminUserUpdate,
  validateObjectIdParam,
  validateAdminUsersQuery,
  validateAuditQuery
};
