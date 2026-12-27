const express = require('express');
const bcrypt = require('bcrypt');
const User = require('../models/userModel');
const {
  recordActivity,
  getActivityLogs,
  getUserActivitySummary
} = require('../models/activityModel');
const { authenticateJWT } = require('../middleware/authMiddleware');
const { validateProfileUpdate } = require('../middleware/validateMiddleware');
const { AppError, asyncHandler } = require('../middleware/errorMiddleware');

const router = express.Router();
const BCRYPT_SALT_ROUNDS = 10;

// Each protected user route applies authenticateJWT explicitly so unmatched root paths reach 404

/**
 * GET /dashboard
 * Protected user dashboard displaying authenticated user details and SQLite activity summary.
 */
router.get(
  '/dashboard',
  authenticateJWT,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id).select('-passwordHash');
    if (!user) {
      throw new AppError(404, 'Authenticated user not found.');
    }

    await recordActivity(req.user.id, 'DASHBOARD_ACCESS');

    const [activitySummary, recentActivities] = await Promise.all([
      getUserActivitySummary(req.user.id),
      getActivityLogs({ userId: req.user.id, limit: 5 })
    ]);

    res.status(200).json({
      success: true,
      message: 'Welcome to Manikanta International Exim Dashboard.',
      user: user.toSafeObject(),
      activitySummary,
      recentActivities
    });
  })
);

/**
 * GET /users/me
 * Retrieves the authenticated user's own profile from MongoDB.
 */
router.get(
  '/users/me',
  authenticateJWT,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id).select('-passwordHash');
    if (!user) {
      throw new AppError(404, 'User profile not found.');
    }

    await recordActivity(req.user.id, 'PROFILE_VIEW');

    res.status(200).json({
      success: true,
      user: user.toSafeObject()
    });
  })
);

/**
 * PATCH /users/me
 * Updates the authenticated user's name, email, or password in MongoDB.
 */
router.patch(
  '/users/me',
  authenticateJWT,
  validateProfileUpdate,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id).select('+passwordHash');
    if (!user) {
      throw new AppError(404, 'User profile not found.');
    }

    if (req.body.name !== undefined) {
      user.name = req.body.name.trim();
    }

    if (req.body.email !== undefined) {
      const normalizedEmail = req.body.email.trim().toLowerCase();
      if (normalizedEmail !== user.email) {
        const duplicateUser = await User.findOne({
          email: normalizedEmail,
          _id: { $ne: user._id }
        });
        if (duplicateUser) {
          throw new AppError(409, 'This email is already associated with another account.');
        }
        user.email = normalizedEmail;
      }
    }

    if (req.body.password !== undefined) {
      user.passwordHash = await bcrypt.hash(req.body.password, BCRYPT_SALT_ROUNDS);
    }

    await user.save();
    await recordActivity(req.user.id, 'PROFILE_UPDATE');

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully.',
      user: user.toSafeObject()
    });
  })
);

/**
 * DELETE /users/me
 * Deletes the authenticated user's account from MongoDB and records the audit event.
 */
router.delete(
  '/users/me',
  authenticateJWT,
  asyncHandler(async (req, res) => {
    const deletedUser = await User.findByIdAndDelete(req.user.id);
    if (!deletedUser) {
      throw new AppError(404, 'User profile not found.');
    }

    await recordActivity(req.user.id, 'PROFILE_DELETE');

    res.status(204).send();
  })
);

module.exports = router;
