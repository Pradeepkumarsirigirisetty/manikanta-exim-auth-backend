const path = require('path');
const dotenv = require('dotenv');

// Load environment variables from the project root .env file
const envPath = path.resolve(__dirname, '..', '.env');
dotenv.config({ path: envPath });

const DEFAULT_CORS_ORIGINS = [
  'https://manikantainternationalexim.com',
  'https://www.manikantainternationalexim.com',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173'
];

const parsedCorsOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const env = {
  PORT: Number(process.env.PORT) || 5001,
  NODE_ENV: process.env.NODE_ENV || 'development',
  MONGODB_URI: process.env.MONGODB_URI || '',
  JWT_SECRET: process.env.JWT_SECRET || '',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '1h',
  CORS_ORIGINS: parsedCorsOrigins.length > 0 ? parsedCorsOrigins : DEFAULT_CORS_ORIGINS,
  SQLITE_DB_PATH: path.resolve(
    __dirname,
    '..',
    process.env.SQLITE_DB_PATH || 'data/activity_audit.db'
  ),
  EXPORT_DIR: path.resolve(
    __dirname,
    '..',
    process.env.EXPORT_DIR || 'logs/exports'
  ),
  ACTIVITY_LOG_FILE: path.resolve(
    __dirname,
    '..',
    process.env.ACTIVITY_LOG_FILE || 'logs/activity-events.log'
  )
};

/**
 * Validates that essential environment variables are configured before startup.
 */
function validateEnv() {
  const missing = [];

  if (!env.MONGODB_URI) {
    missing.push('MONGODB_URI');
  }

  if (!env.JWT_SECRET) {
    missing.push('JWT_SECRET');
  }

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}. Please configure them in your .env file.`
    );
  }
}

module.exports = {
  env,
  validateEnv
};
