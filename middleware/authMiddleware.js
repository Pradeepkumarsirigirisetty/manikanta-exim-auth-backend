const jwt = require('jsonwebtoken');
const User = require('../models/userModel');
const { env } = require('../config/env');
const { AppError } = require('./errorMiddleware');

/**
 * Verifies the JWT Bearer token from the Authorization header,
 * loads the authenticated user from MongoDB (excluding passwordHash),
 * and attaches safe user details to req.user.
 */
async function authenticateJWT(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next(
        new AppError(401, 'Authentication required. Please provide a Bearer token.')
      );
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return next(new AppError(401, 'Authentication token is missing.'));
    }

    const decoded = jwt.verify(token, env.JWT_SECRET);

    if (!decoded || !decoded.userId) {
      return next(new AppError(401, 'Invalid authentication token payload.'));
    }

    // Fetch current user from MongoDB and explicitly exclude passwordHash
    const user = await User.findById(decoded.userId).select('-passwordHash');
    if (!user) {
      return next(
        new AppError(401, 'User associated with this token no longer exists.')
      );
    }

    req.user = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role
    };

    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  authenticateJWT
};
