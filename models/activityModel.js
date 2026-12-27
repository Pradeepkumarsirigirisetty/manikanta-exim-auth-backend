const { runQuery, getQuery, allQuery } = require('../config/sqlite');
const { appendActivityEventAsync } = require('../utils/fileHandler');

/**
 * CREATE: Inserts a new activity record into SQLite using a parameterized SQL query.
 */
async function createActivityLog(userId, action, timestamp = new Date().toISOString()) {
  const result = await runQuery(
    `INSERT INTO activity_logs (user_id, action, timestamp) VALUES (?, ?, ?);`,
    [String(userId), action, timestamp]
  );
  return getActivityLogById(result.lastID);
}

/**
 * READ (Single + JOIN): Fetches one activity log joined with its activity_types metadata.
 */
async function getActivityLogById(id) {
  return getQuery(
    `
    SELECT
      l.id,
      l.user_id,
      l.action,
      t.category,
      t.description,
      l.timestamp
    FROM activity_logs l
    INNER JOIN activity_types t ON l.action = t.code
    WHERE l.id = ?;
    `,
    [id]
  );
}

/**
 * READ (List + Filter + JOIN): Retrieves activity records joined with activity_types.
 * Uses parameterized SQL placeholders (?) to prevent SQL injection.
 */
async function getActivityLogs({ userId, action, category, limit = 100 } = {}) {
  const conditions = [];
  const params = [];

  if (userId) {
    conditions.push('l.user_id = ?');
    params.push(String(userId));
  }

  if (action) {
    conditions.push('l.action = ?');
    params.push(String(action).toUpperCase());
  }

  if (category) {
    conditions.push('t.category = ?');
    params.push(String(category).toUpperCase());
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 1000);
  params.push(safeLimit);

  return allQuery(
    `
    SELECT
      l.id,
      l.user_id,
      l.action,
      t.category,
      t.description,
      l.timestamp
    FROM activity_logs l
    INNER JOIN activity_types t ON l.action = t.code
    ${whereClause}
    ORDER BY l.id DESC
    LIMIT ?;
    `,
    params
  );
}

/**
 * READ (Aggregate + JOIN): Returns activity counts grouped by category for a user.
 */
async function getUserActivitySummary(userId) {
  return allQuery(
    `
    SELECT
      t.category,
      COUNT(l.id) AS count
    FROM activity_logs l
    INNER JOIN activity_types t ON l.action = t.code
    WHERE l.user_id = ?
    GROUP BY t.category
    ORDER BY count DESC;
    `,
    [String(userId)]
  );
}

/**
 * UPDATE: Updates an existing activity record in SQLite using parameterized SQL.
 */
async function updateActivityLog(id, { userId, action, timestamp } = {}) {
  const existing = await getActivityLogById(id);
  if (!existing) {
    return null;
  }

  const nextUserId = userId !== undefined ? String(userId) : existing.user_id;
  const nextAction = action !== undefined ? String(action).toUpperCase() : existing.action;
  const nextTimestamp = timestamp !== undefined ? timestamp : existing.timestamp;

  await runQuery(
    `UPDATE activity_logs SET user_id = ?, action = ?, timestamp = ? WHERE id = ?;`,
    [nextUserId, nextAction, nextTimestamp, id]
  );

  return getActivityLogById(id);
}

/**
 * UPDATE (Lookup Table): Updates the description of an activity type.
 */
async function updateActivityTypeDescription(code, description) {
  const result = await runQuery(
    `UPDATE activity_types SET description = ? WHERE code = ?;`,
    [description, String(code).toUpperCase()]
  );
  return result.changes > 0;
}

/**
 * DELETE: Removes a single activity log record by primary key id.
 */
async function deleteActivityLogById(id) {
  const result = await runQuery(`DELETE FROM activity_logs WHERE id = ?;`, [id]);
  return result.changes > 0;
}

/**
 * DELETE: Removes all activity log records belonging to a specific user_id.
 */
async function deleteActivityLogsByUserId(userId) {
  const result = await runQuery(`DELETE FROM activity_logs WHERE user_id = ?;`, [
    String(userId)
  ]);
  return result.changes;
}

/**
 * READ (Lookup Table): Lists all supported activity types.
 */
async function getAllActivityTypes() {
  return allQuery(`SELECT code, category, description, created_at FROM activity_types ORDER BY code ASC;`);
}

/**
 * Records an activity in SQLite and appends a safe event line asynchronously to disk.
 * Never writes passwords or JWT tokens.
 */
async function recordActivity(userId, action) {
  const record = await createActivityLog(userId, action);
  await appendActivityEventAsync({
    userId: record.user_id,
    action: record.action,
    timestamp: record.timestamp
  });
  return record;
}

module.exports = {
  createActivityLog,
  getActivityLogById,
  getActivityLogs,
  getUserActivitySummary,
  updateActivityLog,
  updateActivityTypeDescription,
  deleteActivityLogById,
  deleteActivityLogsByUserId,
  getAllActivityTypes,
  recordActivity
};
