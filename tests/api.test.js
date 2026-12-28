const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

// Configure isolated test environment variables before loading project modules
const TEST_ROOT = path.join(os.tmpdir(), `manikanta-exim-test-${Date.now()}`);
process.env.PORT = '0';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_jwt_secret_for_manikanta_exim';
process.env.JWT_EXPIRES_IN = '1h';
process.env.SQLITE_DB_PATH = path.join(TEST_ROOT, 'test_audit.db');
process.env.EXPORT_DIR = path.join(TEST_ROOT, 'exports');
process.env.ACTIVITY_LOG_FILE = path.join(TEST_ROOT, 'activity-events.log');

const { initSQLite, closeSQLite, runQuery } = require('../config/sqlite');
const {
  createActivityLog,
  getActivityLogById,
  getActivityLogs,
  updateActivityLog,
  updateActivityTypeDescription,
  deleteActivityLogById,
  deleteActivityLogsByUserId
} = require('../models/activityModel');
const {
  appendActivityEventAsync,
  readActivityEventsAsync,
  writeJsonFileAsync,
  readJsonFileAsync
} = require('../utils/fileHandler');
const { exportActivityLogsAsCsv, CSV_HEADER } = require('../utils/csvStreamExporter');
const User = require('../models/userModel');
const app = require('../app');
const { connectMongoDB, closeMongoDB } = require('../config/mongodb');

const USE_REAL_MONGO = Boolean(process.env.TEST_MONGODB_URI);

/**
 * Lightweight in-memory Mongoose User model stub used ONLY when TEST_MONGODB_URI is unset
 * (e.g., when no local mongod daemon is running on the test machine).
 */
function installInMemoryUserStub() {
  const store = [];
  const originals = {
    findOne: User.findOne,
    findById: User.findById,
    create: User.create,
    findByIdAndDelete: User.findByIdAndDelete,
    find: User.find,
    countDocuments: User.countDocuments
  };

  function wrapDoc(raw) {
    const doc = { ...raw };
    doc.toSafeObject = () => ({
      id: doc._id.toString(),
      name: doc.name,
      email: doc.email,
      role: doc.role,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt
    });
    doc.save = async () => {
      const idx = store.findIndex((u) => u._id.toString() === doc._id.toString());
      if (idx === -1) {
        throw new Error('Document not found');
      }
      const duplicate = store.find(
        (u) => u.email === doc.email.toLowerCase() && u._id.toString() !== doc._id.toString()
      );
      if (duplicate) {
        const err = new Error('Duplicate key error');
        err.code = 11000;
        err.keyPattern = { email: 1 };
        throw err;
      }
      doc.email = doc.email.toLowerCase();
      doc.updatedAt = new Date();
      store[idx] = {
        _id: doc._id,
        name: doc.name,
        email: doc.email,
        passwordHash: doc.passwordHash,
        role: doc.role,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt
      };
      return doc;
    };
    return doc;
  }

  function applySelect(doc, selectClause) {
    if (!doc) return null;
    const cloned = wrapDoc(doc);
    if (!selectClause || !selectClause.includes('+passwordHash')) {
      delete cloned.passwordHash;
    }
    return cloned;
  }

  function matchesFilter(doc, filter = {}) {
    if (filter.email !== undefined && doc.email !== filter.email) {
      return false;
    }
    if (filter.role !== undefined && doc.role !== filter.role) {
      return false;
    }
    if (filter._id && filter._id.$ne !== undefined) {
      if (doc._id.toString() === filter._id.$ne.toString()) {
        return false;
      }
    }
    if (Array.isArray(filter.$or)) {
      const matchedAny = filter.$or.some((clause) => {
        const [[field, regex]] = Object.entries(clause);
        return regex.test(doc[field] || '');
      });
      if (!matchedAny) {
        return false;
      }
    }
    return true;
  }

  function makeQuery(resolver) {
    let selectClause = '';
    const q = {
      select(clause) {
        selectClause = clause;
        return q;
      },
      then(resolve, reject) {
        return Promise.resolve()
          .then(() => resolver(selectClause))
          .then(resolve, reject);
      }
    };
    return q;
  }

  User.findOne = (filter) =>
    makeQuery((selectClause) => {
      const found = store.find((doc) => matchesFilter(doc, filter));
      return applySelect(found, selectClause);
    });

  User.findById = (id) =>
    makeQuery((selectClause) => {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        const err = new Error('Cast to ObjectId failed');
        err.name = 'CastError';
        err.path = '_id';
        throw err;
      }
      const found = store.find((doc) => doc._id.toString() === String(id));
      return applySelect(found, selectClause);
    });

  User.create = async (payload) => {
    const email = payload.email.trim().toLowerCase();
    if (store.some((u) => u.email === email)) {
      const err = new Error('Duplicate email');
      err.code = 11000;
      err.keyPattern = { email: 1 };
      throw err;
    }
    const now = new Date();
    const record = {
      _id: new mongoose.Types.ObjectId(),
      name: payload.name.trim(),
      email,
      passwordHash: payload.passwordHash,
      role: payload.role || 'user',
      createdAt: now,
      updatedAt: now
    };
    store.push(record);
    return applySelect(record, '-passwordHash');
  };

  User.findByIdAndDelete = async (id) => {
    const idx = store.findIndex((doc) => doc._id.toString() === String(id));
    if (idx === -1) return null;
    const [removed] = store.splice(idx, 1);
    return applySelect(removed, '-passwordHash');
  };

  User.find = (filter = {}) => {
    let sortObj = null;
    let skipVal = 0;
    let limitVal = Infinity;
    let selectClause = '';

    const chain = {
      select(clause) {
        selectClause = clause;
        return chain;
      },
      sort(obj) {
        sortObj = obj;
        return chain;
      },
      skip(n) {
        skipVal = n;
        return chain;
      },
      limit(n) {
        limitVal = n;
        return chain;
      },
      then(resolve, reject) {
        return Promise.resolve()
          .then(() => {
            let results = store.filter((doc) => matchesFilter(doc, filter));
            if (sortObj) {
              const [[field, dir]] = Object.entries(sortObj);
              results = [...results].sort((a, b) => {
                const av = a[field];
                const bv = b[field];
                if (av < bv) return -1 * dir;
                if (av > bv) return 1 * dir;
                return 0;
              });
            }
            const sliced = results.slice(skipVal, skipVal + limitVal);
            return sliced.map((doc) => applySelect(doc, selectClause));
          })
          .then(resolve, reject);
      }
    };
    return chain;
  };

  User.countDocuments = async (filter = {}) =>
    store.filter((doc) => matchesFilter(doc, filter)).length;

  return {
    store,
    restore() {
      Object.assign(User, originals);
    }
  };
}

describe('Manikanta International Exim Auth Backend Suite', () => {
  let server;
  let baseUrl;
  let stubHandle = null;

  before(async () => {
    await fs.mkdir(TEST_ROOT, { recursive: true });
    await initSQLite(process.env.SQLITE_DB_PATH);

    if (USE_REAL_MONGO) {
      await connectMongoDB(process.env.TEST_MONGODB_URI);
      await User.deleteMany({});
    } else {
      stubHandle = installInMemoryUserStub();
    }

    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (USE_REAL_MONGO) {
      await User.deleteMany({});
      await closeMongoDB();
    } else if (stubHandle) {
      stubHandle.restore();
    }
    await closeSQLite();
    await fs.rm(TEST_ROOT, { recursive: true, force: true });
  });

  describe('SQLite Constraints, Parameterized Queries, JOINs & CRUD', () => {
    it('enforces CHECK and FOREIGN KEY constraints and supports full CRUD + JOINs', async () => {
      // CHECK constraint on activity_types.category
      await assert.rejects(
        () =>
          runQuery(
            `INSERT INTO activity_types (code, category, description) VALUES (?, ?, ?)`,
            ['BAD_TYPE', 'INVALID_CATEGORY', 'Should fail']
          ),
        (err) => err.code === 'SQLITE_CONSTRAINT'
      );

      // FOREIGN KEY constraint on activity_logs.action
      await assert.rejects(
        () => createActivityLog('user-fk-test', 'NON_EXISTENT_ACTION'),
        (err) => err.code === 'SQLITE_CONSTRAINT'
      );

      // CREATE
      const created = await createActivityLog('user-crud-1', 'USER_REGISTER');
      assert.ok(created.id > 0);
      assert.equal(created.category, 'AUTH');

      // READ with INNER JOIN
      const fetched = await getActivityLogById(created.id);
      assert.equal(fetched.action, 'USER_REGISTER');
      assert.equal(fetched.description, 'New user account registered');

      // UPDATE activity_logs and activity_types
      const updated = await updateActivityLog(created.id, { action: 'PROFILE_UPDATE' });
      assert.equal(updated.action, 'PROFILE_UPDATE');
      assert.equal(updated.category, 'PROFILE');

      const typeUpdated = await updateActivityTypeDescription(
        'PROFILE_UPDATE',
        'User updated profile details'
      );
      assert.equal(typeUpdated, true);

      // DELETE
      const deleted = await deleteActivityLogById(created.id);
      assert.equal(deleted, true);

      const afterDelete = await getActivityLogById(created.id);
      assert.equal(afterDelete, undefined);

      // Bulk delete by userId
      await createActivityLog('user-bulk-del', 'USER_LOGIN');
      const deletedCount = await deleteActivityLogsByUserId('user-bulk-del');
      assert.equal(deletedCount, 1);
    });
  });

  describe('Node.js fs Async & Readable/Transform/Writable CSV Streams', () => {
    it('sanitizes secrets in async fs logs and exports escaped CSV via streams', async () => {
      const logFile = path.join(TEST_ROOT, 'unit-events.log');
      await appendActivityEventAsync(
        {
          userId: 'u-123',
          action: 'USER_LOGIN',
          password: 'secret-password',
          token: 'secret-jwt-token'
        },
        logFile
      );

      const events = await readActivityEventsAsync(logFile);
      assert.equal(events.length, 1);
      assert.equal(events[0].password, undefined);
      assert.equal(events[0].token, undefined);

      const csvPath = path.join(TEST_ROOT, 'exports', 'unit-export.csv');
      const sampleRecords = [
        {
          id: 1,
          user_id: 'u-123',
          action: 'USER_LOGIN',
          category: 'AUTH',
          description: 'Logged in, "safely"',
          timestamp: '2026-12-27T10:00:00.000Z'
        }
      ];

      const exportMeta = await exportActivityLogsAsCsv({
        records: sampleRecords,
        outputFilePath: csvPath
      });
      assert.equal(exportMeta.recordCount, 1);

      const csvContent = await fs.readFile(csvPath, 'utf8');
      assert.ok(csvContent.startsWith(CSV_HEADER));
      assert.ok(csvContent.includes('"Logged in, ""safely"""'));

      const summaryJson = await readJsonFileAsync(exportMeta.summaryPath);
      assert.equal(summaryJson.recordCount, 1);

      // Empty export still emits header row
      const emptyCsvPath = path.join(TEST_ROOT, 'exports', 'empty-export.csv');
      await exportActivityLogsAsCsv({ records: [], outputFilePath: emptyCsvPath });
      const emptyContent = await fs.readFile(emptyCsvPath, 'utf8');
      assert.equal(emptyContent, CSV_HEADER);

      // writeJsonFileAsync strips sensitive keys
      const safeJsonPath = path.join(TEST_ROOT, 'safe.json');
      await writeJsonFileAsync(safeJsonPath, { ok: true, jwt: 'nope', passwordHash: 'nope' });
      const parsedSafe = await readJsonFileAsync(safeJsonPath);
      assert.deepEqual(parsedSafe, { ok: true });
    });
  });

  describe('REST API Authentication, RBAC, CRUD & Audit Flows', () => {
    let userToken;
    let userId;
    let adminToken;
    let secondUserId;

    it('GET /health returns 200 with SQLite connected and CORS headers work for allowed origins', async () => {
      const res = await fetch(`${baseUrl}/health`, {
        headers: { Origin: 'https://manikantainternationalexim.com' }
      });
      assert.equal(res.status, 200);
      assert.equal(
        res.headers.get('access-control-allow-origin'),
        'https://manikantainternationalexim.com'
      );
      const body = await res.json();
      assert.equal(body.databases.sqlite, 'connected');

      const preflightRes = await fetch(`${baseUrl}/login`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:5173',
          'Access-Control-Request-Method': 'POST'
        }
      });
      assert.equal(preflightRes.status, 204);
      assert.equal(
        preflightRes.headers.get('access-control-allow-origin'),
        'http://localhost:5173'
      );
    });

    it('POST /signup validates input (400), blocks admin role (403), prevents duplicates (409), and registers user (201)', async () => {
      // 400 validation error
      const badRes = await fetch(`${baseUrl}/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'A', email: 'bad-email', password: '12' })
      });
      assert.equal(badRes.status, 400);

      // 400 malformed JSON
      const malformedRes = await fetch(`${baseUrl}/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"name": "Broken"'
      });
      assert.equal(malformedRes.status, 400);

      // 403 privilege escalation attempt
      const escalationRes = await fetch(`${baseUrl}/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Sneaky User',
          email: 'sneaky@manikantaexim.com',
          password: 'Password@123',
          role: 'admin'
        })
      });
      assert.equal(escalationRes.status, 403);

      // 201 valid signup
      const okRes = await fetch(`${baseUrl}/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Ravi Kumar',
          email: 'Ravi.Kumar@ManikantaExim.com',
          password: 'Password@123'
        })
      });
      assert.equal(okRes.status, 201);
      const okBody = await okRes.json();
      assert.equal(okBody.user.email, 'ravi.kumar@manikantaexim.com');
      assert.equal(okBody.user.role, 'user');
      assert.equal(okBody.user.passwordHash, undefined);
      userId = okBody.user.id;

      // Second user for search/sort testing
      const secondRes = await fetch(`${baseUrl}/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Anitha Reddy',
          email: 'anitha@manikantaexim.com',
          password: 'Password@123'
        })
      });
      assert.equal(secondRes.status, 201);
      secondUserId = (await secondRes.json()).user.id;

      // 409 duplicate email
      const dupRes = await fetch(`${baseUrl}/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Ravi Duplicate',
          email: 'ravi.kumar@manikantaexim.com',
          password: 'Password@123'
        })
      });
      assert.equal(dupRes.status, 409);
    });

    it('POST /login returns 401 on wrong password and 200 with JWT on valid credentials', async () => {
      const failRes = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'ravi.kumar@manikantaexim.com',
          password: 'WrongPassword!'
        })
      });
      assert.equal(failRes.status, 401);

      const okRes = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'ravi.kumar@manikantaexim.com',
          password: 'Password@123'
        })
      });
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      assert.ok(okBody.token);
      assert.equal(okBody.user.passwordHash, undefined);
      userToken = okBody.token;
    });

    it('GET /dashboard blocks missing/invalid JWT (401) and returns user details without activity logs (200)', async () => {
      const unauthRes = await fetch(`${baseUrl}/dashboard`);
      assert.equal(unauthRes.status, 401);

      const invalidJwtRes = await fetch(`${baseUrl}/dashboard`, {
        headers: { Authorization: 'Bearer invalid.jwt.token' }
      });
      assert.equal(invalidJwtRes.status, 401);

      const okRes = await fetch(`${baseUrl}/dashboard`, {
        headers: { Authorization: `Bearer ${userToken}` }
      });
      assert.equal(okRes.status, 200);
      const body = await okRes.json();
      assert.equal(body.user.id, userId);
      assert.equal(body.user.passwordHash, undefined);
      assert.equal(body.activitySummary, undefined);
      assert.equal(body.recentActivities, undefined);
      assert.equal(body.upcomingFeatures.version, '2.0');
    });

    it('GET & PATCH /users/me support profile read, update, duplicate email conflict, and forbid role change', async () => {
      const meRes = await fetch(`${baseUrl}/users/me`, {
        headers: { Authorization: `Bearer ${userToken}` }
      });
      assert.equal(meRes.status, 200);
      assert.equal((await meRes.json()).user.passwordHash, undefined);

      // Forbid role escalation via PATCH
      const roleRes = await fetch(`${baseUrl}/users/me`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${userToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ role: 'admin' })
      });
      assert.equal(roleRes.status, 403);

      // Duplicate email conflict
      const conflictRes = await fetch(`${baseUrl}/users/me`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${userToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: 'anitha@manikantaexim.com' })
      });
      assert.equal(conflictRes.status, 409);

      // Valid profile update (name + password)
      const patchRes = await fetch(`${baseUrl}/users/me`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${userToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ name: 'Ravi Kumar Updated', password: 'NewPassword@123' })
      });
      assert.equal(patchRes.status, 200);
      assert.equal((await patchRes.json()).user.name, 'Ravi Kumar Updated');

      // Confirm new password works and old password fails
      const oldLogin = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'ravi.kumar@manikantaexim.com',
          password: 'Password@123'
        })
      });
      assert.equal(oldLogin.status, 401);

      const newLogin = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'ravi.kumar@manikantaexim.com',
          password: 'NewPassword@123'
        })
      });
      assert.equal(newLogin.status, 200);
      userToken = (await newLogin.json()).token;
    });

    it('Admin endpoints reject regular users (403) and allow admins to search, filter, sort, view audit, and export CSV', async () => {
      // Non-admin blocked
      const forbiddenRes = await fetch(`${baseUrl}/admin/users`, {
        headers: { Authorization: `Bearer ${userToken}` }
      });
      assert.equal(forbiddenRes.status, 403);

      // Seed admin account directly in User model
      const adminPasswordHash = await bcrypt.hash('Admin@12345', 10);
      await User.create({
        name: 'Exim Admin',
        email: 'admin@manikantaexim.com',
        passwordHash: adminPasswordHash,
        role: 'admin'
      });

      const adminLoginRes = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@manikantaexim.com',
          password: 'Admin@12345'
        })
      });
      assert.equal(adminLoginRes.status, 200);
      adminToken = (await adminLoginRes.json()).token;

      // Search, filter & sort
      const searchRes = await fetch(
        `${baseUrl}/admin/users?search=anitha&role=user&sortBy=name&order=asc`,
        {
          headers: { Authorization: `Bearer ${adminToken}` }
        }
      );
      assert.equal(searchRes.status, 200);
      const searchBody = await searchRes.json();
      assert.equal(searchBody.users.length, 1);
      assert.equal(searchBody.users[0].email, 'anitha@manikantaexim.com');
      assert.equal(searchBody.users[0].passwordHash, undefined);

      // Invalid filter -> 400
      const badQueryRes = await fetch(`${baseUrl}/admin/users?role=superadmin`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(badQueryRes.status, 400);

      // Get specific user -> 200, invalid ID -> 400, missing ID -> 404
      const singleRes = await fetch(`${baseUrl}/admin/users/${secondUserId}`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(singleRes.status, 200);

      const badIdRes = await fetch(`${baseUrl}/admin/users/not-a-valid-objectid`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(badIdRes.status, 400);

      const missingIdRes = await fetch(
        `${baseUrl}/admin/users/${new mongoose.Types.ObjectId().toString()}`,
        {
          headers: { Authorization: `Bearer ${adminToken}` }
        }
      );
      assert.equal(missingIdRes.status, 404);

      // Audit logs -> 200 and never contains passwords or tokens
      const auditRes = await fetch(`${baseUrl}/admin/audit?limit=50`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(auditRes.status, 200);
      const auditText = await auditRes.text();
      const auditBody = JSON.parse(auditText);
      assert.ok(auditBody.records.length >= 4);
      assert.equal(auditText.includes('NewPassword@123'), false);
      assert.equal(auditText.includes(adminToken), false);

      // CSV export via streams -> 200
      const csvRes = await fetch(`${baseUrl}/admin/audit/export`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(csvRes.status, 200);
      assert.ok(csvRes.headers.get('content-type').includes('text/csv'));
      const csvText = await csvRes.text();
      assert.ok(csvText.startsWith(CSV_HEADER));
      assert.ok(csvText.includes('USER_REGISTER'));
      assert.ok(csvText.includes('ADMIN_AUDIT_EXPORT'));

      // Admin controls: PATCH /admin/users/:id and DELETE /admin/users/:id
      const forbiddenPatch = await fetch(`${baseUrl}/admin/users/${secondUserId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${userToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ name: 'Blocked Edit' })
      });
      assert.equal(forbiddenPatch.status, 403);

      const dupAdminEmailRes = await fetch(`${baseUrl}/admin/users/${secondUserId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: 'ravi.kumar@manikantaexim.com' })
      });
      assert.equal(dupAdminEmailRes.status, 409);

      const adminPatchRes = await fetch(`${baseUrl}/admin/users/${secondUserId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ name: 'Anitha Admin Updated', role: 'admin' })
      });
      assert.equal(adminPatchRes.status, 200);
      const adminPatchBody = await adminPatchRes.json();
      assert.equal(adminPatchBody.user.name, 'Anitha Admin Updated');
      assert.equal(adminPatchBody.user.role, 'admin');

      const adminDeleteRes = await fetch(`${baseUrl}/admin/users/${secondUserId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(adminDeleteRes.status, 204);

      const deletedLookupRes = await fetch(`${baseUrl}/admin/users/${secondUserId}`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(deletedLookupRes.status, 404);

      // POST /logout records USER_LOGOUT
      const logoutRes = await fetch(`${baseUrl}/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${userToken}` }
      });
      assert.equal(logoutRes.status, 200);
    });

    it('DELETE /users/me deletes account (204), invalidates future token use (401), and handles 404/500', async () => {
      const delRes = await fetch(`${baseUrl}/users/me`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${userToken}` }
      });
      assert.equal(delRes.status, 204);
      assert.equal(await delRes.text(), '');

      // Token for deleted user is rejected
      const afterDelRes = await fetch(`${baseUrl}/users/me`, {
        headers: { Authorization: `Bearer ${userToken}` }
      });
      assert.equal(afterDelRes.status, 401);

      // Unknown route -> 404
      const unknownRes = await fetch(`${baseUrl}/non-existent-route`);
      assert.equal(unknownRes.status, 404);

      // Simulated unexpected internal error -> 500
      const origFindById = User.findById;
      User.findById = () => {
        throw new Error('Simulated unexpected database outage');
      };
      try {
        const errRes = await fetch(`${baseUrl}/users/me`, {
          headers: { Authorization: `Bearer ${adminToken}` }
        });
        assert.equal(errRes.status, 500);
        const errBody = await errRes.json();
        assert.equal(errBody.success, false);
      } finally {
        User.findById = origFindById;
      }
    });
  });
});
