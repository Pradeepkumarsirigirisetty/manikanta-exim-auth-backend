const fs = require('fs/promises');
const path = require('path');
const { env } = require('../config/env');

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'jwt',
  'authorization',
  'secret'
]);

/**
 * Recursively removes sensitive fields so passwords and JWT tokens are never written to disk.
 */
function sanitizeForLog(value) {
  if (value === null || value === undefined) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map(sanitizeForLog);
  }

  if (typeof value === 'object') {
    const cleaned = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        continue;
      }
      cleaned[key] = sanitizeForLog(val);
    }
    return cleaned;
  }

  return value;
}

/**
 * Ensures that the parent directory for a file path exists asynchronously.
 */
async function ensureParentDirectory(targetPath) {
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });
}

/**
 * Asynchronously appends a safe activity record line to a local log file using fs.promises.
 */
async function appendActivityEventAsync(event, logFilePath = env.ACTIVITY_LOG_FILE) {
  await ensureParentDirectory(logFilePath);
  const safeEvent = sanitizeForLog({
    timestamp: event.timestamp || new Date().toISOString(),
    userId: String(event.userId || 'unknown'),
    action: event.action || 'UNKNOWN_ACTION',
    status: event.status || 'SUCCESS'
  });

  const line = `${JSON.stringify(safeEvent)}\n`;
  await fs.appendFile(logFilePath, line, 'utf8');
  return safeEvent;
}

/**
 * Asynchronously reads activity event lines from the local log file using fs.promises.readFile.
 */
async function readActivityEventsAsync(logFilePath = env.ACTIVITY_LOG_FILE) {
  try {
    const content = await fs.readFile(logFilePath, 'utf8');
    return content
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  } catch (err) {
    if (err.code === 'ENOENT') {
      return [];
    }
    throw err;
  }
}

/**
 * Asynchronously writes JSON data to a file using fs.promises.writeFile.
 */
async function writeJsonFileAsync(filePath, data) {
  await ensureParentDirectory(filePath);
  const safeData = sanitizeForLog(data);
  await fs.writeFile(filePath, JSON.stringify(safeData, null, 2), 'utf8');
  return filePath;
}

/**
 * Asynchronously reads and parses JSON data from a file using fs.promises.readFile.
 */
async function readJsonFileAsync(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

module.exports = {
  sanitizeForLog,
  ensureParentDirectory,
  appendActivityEventAsync,
  readActivityEventsAsync,
  writeJsonFileAsync,
  readJsonFileAsync
};
