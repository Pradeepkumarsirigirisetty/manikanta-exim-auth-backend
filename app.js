const express = require('express');
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const adminRoutes = require('./routes/adminRoutes');
const { pingMongoNative } = require('./config/mongodb');
const { getQuery } = require('./config/sqlite');
const {
  requestLogger,
  notFoundHandler,
  errorHandler
} = require('./middleware/errorMiddleware');
const { corsMiddleware } = require('./middleware/corsMiddleware');

const app = express();

// Enable CORS for configured frontend origins
app.use(corsMiddleware);

// Built-in Express JSON body parser middleware
app.use(express.json({ limit: '100kb' }));

// Request logging middleware (never logs passwords or JWTs)
app.use(requestLogger);

/**
 * Health check endpoint verifying service, MongoDB (native driver ping), and SQLite readiness.
 */
app.get('/health', async (_req, res) => {
  let mongoConnected = false;
  let sqliteConnected = false;

  try {
    mongoConnected = await pingMongoNative();
  } catch (_err) {
    mongoConnected = false;
  }

  try {
    const row = await getQuery('SELECT 1 AS ok;');
    sqliteConnected = Boolean(row && row.ok === 1);
  } catch (_err) {
    sqliteConnected = false;
  }

  res.status(200).json({
    success: true,
    service: 'Manikanta International Exim Auth Backend',
    databases: {
      mongodb: mongoConnected ? 'connected' : 'disconnected',
      sqlite: sqliteConnected ? 'connected' : 'disconnected'
    },
    timestamp: new Date().toISOString()
  });
});

// Mount API route modules
app.use('/', authRoutes);
app.use('/', userRoutes);
app.use('/admin', adminRoutes);

// 404 handler and centralized error handler
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
