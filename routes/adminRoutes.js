const path = require('path');
const express = require('express');
const bcrypt = require('bcrypt');
const User = require('../models/userModel');
const { recordActivity, getActivityLogs } = require('../models/activityModel');
const { getUserRoleSummaryNative } = require('../config/mongodb');
const { env } = require('../config/env');
const { exportActivityLogsAsCsv } = require('../utils/csvStreamExporter');
const { authenticateJWT } = require('../middleware/authMiddleware');
const { authorizeRoles } = require('../middleware/roleMiddleware');
const {
  validateObjectIdParam,
  validateAdminUsersQuery,
  validateAdminUserUpdate,
  validateAuditQuery
} = require('../middleware/validateMiddleware');
const { AppError, asyncHandler } = require('../middleware/errorMiddleware');

const router = express.Router();
const BCRYPT_SALT_ROUNDS = 10;

// Protect all administrator endpoints with JWT authentication + admin role authorization
router.use(authenticateJWT, authorizeRoles('admin'));

/**
 * Escapes special regular expression characters from user search input.
 */
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * GET /admin/users
 * Lists registered users with case-insensitive search, role filtering, sorting, and pagination.
 */
router.get(
  '/users',
  validateAdminUsersQuery,
  asyncHandler(async (req, res) => {
    const {
      search,
      role,
      sortBy = 'createdAt',
      order = 'desc',
      page = 1,
      limit = 20
    } = req.query;

    const filter = {};

    if (search && search.trim().length > 0) {
      const searchRegex = new RegExp(escapeRegex(search.trim()), 'i');
      filter.$or = [{ name: searchRegex }, { email: searchRegex }];
    }

    if (role) {
      filter.role = String(role).toLowerCase();
    }

    const pageNum = Number(page) || 1;
    const limitNum = Number(limit) || 20;
    const skip = (pageNum - 1) * limitNum;
    const sortDirection = String(order).toLowerCase() === 'asc' ? 1 : -1;

    const [users, totalMatching, roleSummary] = await Promise.all([
      User.find(filter)
        .select('-passwordHash')
        .sort({ [sortBy]: sortDirection })
        .skip(skip)
        .limit(limitNum),
      User.countDocuments(filter),
      getUserRoleSummaryNative()
    ]);

    await recordActivity(req.user.id, 'ADMIN_USERS_VIEW');

    res.status(200).json({
      success: true,
      count: users.length,
      totalMatching,
      page: pageNum,
      limit: limitNum,
      roleSummary,
      users: users.map((u) => u.toSafeObject())
    });
  })
);

/**
 * GET /admin/users/:id
 * Retrieves a specific registered user by MongoDB _id along with recent SQLite activity logs.
 */
router.get(
  '/users/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.params.id).select('-passwordHash');
    if (!user) {
      throw new AppError(404, 'User not found.');
    }

    const recentActivities = await getActivityLogs({
      userId: req.params.id,
      limit: 20
    });

    await recordActivity(req.user.id, 'ADMIN_USER_DETAIL');

    res.status(200).json({
      success: true,
      user: user.toSafeObject(),
      recentActivities
    });
  })
);

/**
 * PATCH /admin/users/:id
 * Allows an administrator to update any user's name, email, role, or password.
 */
router.patch(
  '/users/:id',
  validateObjectIdParam('id'),
  validateAdminUserUpdate,
  asyncHandler(async (req, res) => {
    const targetUser = await User.findById(req.params.id).select('+passwordHash');
    if (!targetUser) {
      throw new AppError(404, 'User not found.');
    }

    if (
      req.params.id === req.user.id &&
      req.body.role !== undefined &&
      String(req.body.role).toLowerCase() !== 'admin'
    ) {
      throw new AppError(400, 'Administrators cannot remove their own admin role.');
    }

    if (req.body.name !== undefined) {
      targetUser.name = req.body.name.trim();
    }

    if (req.body.email !== undefined) {
      const normalizedEmail = req.body.email.trim().toLowerCase();
      if (normalizedEmail !== targetUser.email) {
        const duplicateUser = await User.findOne({
          email: normalizedEmail,
          _id: { $ne: targetUser._id }
        });
        if (duplicateUser) {
          throw new AppError(409, 'This email is already associated with another account.');
        }
        targetUser.email = normalizedEmail;
      }
    }

    if (req.body.role !== undefined) {
      targetUser.role = String(req.body.role).toLowerCase();
    }

    if (req.body.password !== undefined) {
      targetUser.passwordHash = await bcrypt.hash(req.body.password, BCRYPT_SALT_ROUNDS);
    }

    await targetUser.save();
    await recordActivity(req.user.id, 'ADMIN_USER_UPDATE');

    res.status(200).json({
      success: true,
      message: 'User updated successfully by administrator.',
      user: targetUser.toSafeObject()
    });
  })
);

/**
 * DELETE /admin/users/:id
 * Allows an administrator to delete a user account (excluding their own active admin account).
 */
router.delete(
  '/users/:id',
  validateObjectIdParam('id'),
  asyncHandler(async (req, res) => {
    if (req.params.id === req.user.id) {
      throw new AppError(
        400,
        'Use DELETE /users/me to delete your own administrator account.'
      );
    }

    const deletedUser = await User.findByIdAndDelete(req.params.id);
    if (!deletedUser) {
      throw new AppError(404, 'User not found.');
    }

    await recordActivity(req.user.id, 'ADMIN_USER_DELETE');

    res.status(204).send();
  })
);

/**
 * GET /admin/audit
 * Retrieves activity records from SQLite using an INNER JOIN with activity_types.
 */
router.get(
  '/audit',
  validateAuditQuery,
  asyncHandler(async (req, res) => {
    const { userId, action, category, limit = 100 } = req.query;

    const records = await getActivityLogs({
      userId,
      action,
      category,
      limit
    });

    await recordActivity(req.user.id, 'ADMIN_AUDIT_VIEW');

    res.status(200).json({
      success: true,
      count: records.length,
      records
    });
  })
);

/**
 * GET /admin/audit/export
 * Exports SQLite activity logs as a downloadable CSV file using Readable, Transform, and Writable streams.
 */
router.get(
  '/audit/export',
  validateAuditQuery,
  asyncHandler(async (req, res) => {
    const { userId, action, category, limit = 1000 } = req.query;

    await recordActivity(req.user.id, 'ADMIN_AUDIT_EXPORT');

    const records = await getActivityLogs({
      userId,
      action,
      category,
      limit
    });

    const exportFileName = `activity-audit-${Date.now()}.csv`;
    const outputFilePath = path.join(env.EXPORT_DIR, exportFileName);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="manikanta-exim-activity-audit.csv"'
    );

    await exportActivityLogsAsCsv({
      records,
      outputFilePath,
      responseStream: res
    });
  })
);

module.exports = router;
