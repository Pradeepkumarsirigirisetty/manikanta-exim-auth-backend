const bcrypt = require('bcrypt');
const { env, validateEnv } = require('../config/env');
const { connectMongoDB, closeMongoDB } = require('../config/mongodb');
const { initSQLite, closeSQLite } = require('../config/sqlite');
const User = require('../models/userModel');
const { recordActivity } = require('../models/activityModel');

/**
 * CLI helper script to seed or promote an administrator account.
 * Usage:
 *   npm run seed:admin
 * Or with custom credentials:
 *   ADMIN_NAME="Admin User" ADMIN_EMAIL="admin@manikantaexim.com" ADMIN_PASSWORD="AdminPassword123" npm run seed:admin
 */
async function seedAdmin() {
  validateEnv();

  const name = (process.env.ADMIN_NAME || 'Manikanta Exim Admin').trim();
  const email = (process.env.ADMIN_EMAIL || 'admin@manikantaexim.com').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'Admin@12345';

  try {
    await connectMongoDB(env.MONGODB_URI);
    await initSQLite(env.SQLITE_DB_PATH);

    const passwordHash = await bcrypt.hash(password, 10);
    let adminUser = await User.findOne({ email }).select('+passwordHash');

    if (adminUser) {
      adminUser.name = name;
      adminUser.role = 'admin';
      adminUser.passwordHash = passwordHash;
      await adminUser.save();
      console.log(`Updated existing user '${email}' to role 'admin'.`);
    } else {
      adminUser = await User.create({
        name,
        email,
        passwordHash,
        role: 'admin'
      });
      await recordActivity(adminUser._id.toString(), 'USER_REGISTER');
      console.log(`Created admin user '${email}'.`);
    }

    console.log('Admin account details:', adminUser.toSafeObject());
  } finally {
    await closeMongoDB();
    await closeSQLite();
  }
}

seedAdmin().catch((err) => {
  console.error('Failed to seed admin:', err.message);
  process.exit(1);
});
