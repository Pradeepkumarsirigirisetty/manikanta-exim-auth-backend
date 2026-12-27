const { AppError } = require('./errorMiddleware');

/**
 * Role-based authorization middleware factory.
 * Restricts route access to users whose role matches one of the allowed roles.
 */
function authorizeRoles(...allowedRoles) {
  return function roleGuard(req, res, next) {
    if (!req.user) {
      return next(new AppError(401, 'Authentication required.'));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError(
          403,
          `Access forbidden. Required role: ${allowedRoles.join(' or ')}.`
        )
      );
    }

    return next();
  };
}

module.exports = {
  authorizeRoles
};
