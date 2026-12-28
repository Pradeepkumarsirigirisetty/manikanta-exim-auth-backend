const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { env } = require('./env');

let db = null;

// Predefined activity types stored in the related lookup table for SQL JOIN queries
const DEFAULT_ACTIVITY_TYPES = [
  {
    code: 'USER_REGISTER',
    category: 'AUTH',
    description: 'New user account registered'
  },
  {
    code: 'USER_LOGIN',
    category: 'AUTH',
    description: 'User logged in and received JWT token'
  },
  {
    code: 'USER_LOGOUT',
    category: 'AUTH',
    description: 'User signed out of portal session'
  },
  {
    code: 'DASHBOARD_ACCESS',
    category: 'AUTH',
    description: 'Authenticated user accessed protected dashboard'
  },
  {
    code: 'PROFILE_VIEW',
    category: 'PROFILE',
    description: 'User retrieved own profile details'
  },
  {
    code: 'PROFILE_UPDATE',
    category: 'PROFILE',
    description: 'User updated own profile information'
  },
  {
    code: 'PROFILE_DELETE',
    category: 'PROFILE',
    description: 'User deleted own account'
  },
  {
    code: 'ADMIN_USERS_VIEW',
    category: 'ADMIN',
    description: 'Administrator listed or searched registered users'
  },
  {
    code: 'ADMIN_USER_DETAIL',
    category: 'ADMIN',
    description: 'Administrator viewed a specific user record'
  },
  {
    code: 'ADMIN_USER_UPDATE',
    category: 'ADMIN',
    description: 'Administrator updated user details or role'
  },
  {
    code: 'ADMIN_USER_DELETE',
    category: 'ADMIN',
    description: 'Administrator deleted a user account'
  },
  {
    code: 'ADMIN_AUDIT_VIEW',
    category: 'ADMIN',
    description: 'Administrator viewed SQLite activity logs'
  },
  {
    code: 'ADMIN_AUDIT_EXPORT',
    category: 'ADMIN',
    description: 'Administrator exported activity logs to CSV'
  }
];

/**
 * Executes a write SQL statement (INSERT, UPDATE, DELETE, CREATE) using parameterized queries.
 */
function runQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    if (!db) {
      return reject(new Error('SQLite database is not initialized.'));
    }
    db.run(sql, params, function onRunComplete(err) {
      if (err) {
        return reject(err);
      }
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

/**
 * Executes a parameterized SELECT query returning a single row.
 */
function getQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    if (!db) {
      return reject(new Error('SQLite database is not initialized.'));
    }
    db.get(sql, params, (err, row) => {
      if (err) {
        return reject(err);
      }
      resolve(row);
    });
  });
}

/**
 * Executes a parameterized SELECT query returning all matching rows.
 */
function allQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    if (!db) {
      return reject(new Error('SQLite database is not initialized.'));
    }
    db.all(sql, params, (err, rows) => {
      if (err) {
        return reject(err);
      }
      resolve(rows);
    });
  });
}

/**
 * Initializes the SQLite database connection, creates relational tables with
 * primary keys, foreign keys, and constraints, and seeds activity_types.
 */
async function initSQLite(dbPath = env.SQLITE_DB_PATH) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  db = await new Promise((resolve, reject) => {
    const instance = new sqlite3.Database(dbPath, (err) => {
      if (err) {
        return reject(err);
      }
      resolve(instance);
    });
  });

  // Enforce foreign key constraints in SQLite
  await runQuery('PRAGMA foreign_keys = ON;');

  // Create related activity_types table (parent table)
  await runQuery(`
    CREATE TABLE IF NOT EXISTS activity_types (
      code TEXT PRIMARY KEY,
      category TEXT NOT NULL CHECK (category IN ('AUTH', 'PROFILE', 'ADMIN', 'SYSTEM')),
      description TEXT NOT NULL CHECK (length(trim(description)) > 0),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Create activity_logs table (child table referencing activity_types)
  await runQuery(`
    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL CHECK (length(trim(user_id)) > 0),
      action TEXT NOT NULL,
      timestamp TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (action) REFERENCES activity_types(code)
        ON UPDATE CASCADE
        ON DELETE RESTRICT
    );
  `);

  // Create indexes to optimize filtering and sorting
  await runQuery(
    'CREATE INDEX IF NOT EXISTS idx_activity_logs_user_id ON activity_logs(user_id);'
  );
  await runQuery(
    'CREATE INDEX IF NOT EXISTS idx_activity_logs_action ON activity_logs(action);'
  );

  // Seed default activity types using parameterized INSERT OR IGNORE
  for (const type of DEFAULT_ACTIVITY_TYPES) {
    await runQuery(
      `INSERT OR IGNORE INTO activity_types (code, category, description) VALUES (?, ?, ?);`,
      [type.code, type.category, type.description]
    );
  }

  return db;
}

/**
 * Returns the raw SQLite Database instance.
 */
function getSQLiteDb() {
  if (!db) {
    throw new Error('SQLite database is not initialized.');
  }
  return db;
}

/**
 * Closes the SQLite database connection gracefully.
 */
function closeSQLite() {
  return new Promise((resolve, reject) => {
    if (!db) {
      return resolve();
    }
    db.close((err) => {
      if (err) {
        return reject(err);
      }
      db = null;
      resolve();
    });
  });
}

module.exports = {
  DEFAULT_ACTIVITY_TYPES,
  initSQLite,
  closeSQLite,
  getSQLiteDb,
  runQuery,
  getQuery,
  allQuery
};
