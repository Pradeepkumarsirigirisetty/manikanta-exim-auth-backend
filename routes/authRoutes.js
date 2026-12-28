const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const User = require('../models/userModel');
const { recordActivity } = require('../models/activityModel');
const { env } = require('../config/env');
const { validateSignup, validateLogin } = require('../middleware/validateMiddleware');
const { authenticateJWT } = require('../middleware/authMiddleware');
const { AppError, asyncHandler } = require('../middleware/errorMiddleware');

const router = express.Router();
const BCRYPT_SALT_ROUNDS = 10;

/**
 * POST /signup
 * Registers a new user with default role 'user' and hashed password in MongoDB.
 */
router.post(
  '/signup',
  validateSignup,
  asyncHandler(async (req, res) => {
    const trimmedName = req.body.name.trim();
    const normalizedEmail = req.body.email.trim().toLowerCase();
    const plainPassword = req.body.password;

    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      throw new AppError(409, 'An account with this email already exists.');
    }

    const passwordHash = await bcrypt.hash(plainPassword, BCRYPT_SALT_ROUNDS);

    // Always force default role 'user' regardless of incoming payload
    const newUser = await User.create({
      name: trimmedName,
      email: normalizedEmail,
      passwordHash,
      role: 'user'
    });

    await recordActivity(newUser._id.toString(), 'USER_REGISTER');

    res.status(201).json({
      success: true,
      message: 'User registered successfully.',
      user: newUser.toSafeObject()
    });
  })
);

/**
 * POST /login
 * Authenticates credentials against MongoDB and returns a signed JWT token.
 */
router.post(
  '/login',
  validateLogin,
  asyncHandler(async (req, res) => {
    const normalizedEmail = req.body.email.trim().toLowerCase();
    const plainPassword = req.body.password;

    // Explicitly select passwordHash because it has select: false on the schema
    const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');
    if (!user) {
      throw new AppError(401, 'Invalid email or password.');
    }

    const isPasswordValid = await bcrypt.compare(plainPassword, user.passwordHash);
    if (!isPasswordValid) {
      throw new AppError(401, 'Invalid email or password.');
    }

    const tokenPayload = {
      userId: user._id.toString(),
      email: user.email,
      role: user.role
    };

    const token = jwt.sign(tokenPayload, env.JWT_SECRET, {
      expiresIn: env.JWT_EXPIRES_IN
    });

    // Log only safe identifiers (never log passwords or JWT tokens)
    await recordActivity(user._id.toString(), 'USER_LOGIN');

    res.status(200).json({
      success: true,
      message: 'Login successful.',
      token,
      user: user.toSafeObject()
    });
  })
);

/**
 * POST /logout
 * Records a user logout audit event in SQLite.
 */
router.post(
  '/logout',
  authenticateJWT,
  asyncHandler(async (req, res) => {
    await recordActivity(req.user.id, 'USER_LOGOUT');

    res.status(200).json({
      success: true,
      message: 'Logged out successfully.'
    });
  })
);

module.exports = router;
