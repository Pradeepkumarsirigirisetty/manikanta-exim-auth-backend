const { env, validateEnv } = require('./config/env');
const { connectMongoDB, closeMongoDB } = require('./config/mongodb');
const { initSQLite, closeSQLite } = require('./config/sqlite');
const app = require('./app');

let server = null;

async function startServer() {
  try {
    validateEnv();

    console.log('Connecting to MongoDB (Mongoose + Native Driver)...');
    await connectMongoDB(env.MONGODB_URI);
    console.log('MongoDB connected successfully.');

    console.log('Initializing SQLite activity database...');
    await initSQLite(env.SQLITE_DB_PATH);
    console.log(`SQLite initialized at: ${env.SQLITE_DB_PATH}`);

    server = app.listen(env.PORT, () => {
      console.log(
        `Manikanta International Exim Auth Backend listening on http://localhost:${env.PORT}`
      );
    });

    server.on('error', async (err) => {
      if (err.code === 'EADDRINUSE') {
        console.error(
          `Port ${env.PORT} is already in use. Update PORT in .env (for example PORT=5001) and restart.`
        );
      } else {
        console.error('HTTP server error:', err.message);
      }
      await closeMongoDB();
      await closeSQLite();
      process.exit(1);
    });
  } catch (err) {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  }
}

async function shutdown(signal) {
  console.log(`\nReceived ${signal}. Shutting down gracefully...`);
  try {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await closeMongoDB();
    await closeSQLite();
    console.log('All database connections closed. Goodbye.');
    process.exit(0);
  } catch (err) {
    console.error('Error during shutdown:', err.message);
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startServer();
