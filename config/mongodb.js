const mongoose = require('mongoose');
const { MongoClient } = require('mongodb');
const { env } = require('./env');

let nativeClient = null;
let nativeDb = null;

/**
 * Connects to MongoDB using both Mongoose (ODM) and the Native MongoDB Driver (MongoClient).
 * - Mongoose manages schemas, validation, timestamps, and model CRUD operations.
 * - Native MongoClient demonstrates direct database commands, index creation, and aggregations.
 */
async function connectMongoDB(uri = env.MONGODB_URI) {
  if (!uri) {
    throw new Error('MONGODB_URI is required to connect to MongoDB.');
  }

  // 1. Connect using Mongoose ODM
  await mongoose.connect(uri);

  // 2. Connect using the Native MongoDB Driver
  nativeClient = new MongoClient(uri);
  await nativeClient.connect();

  const dbName = mongoose.connection.name;
  nativeDb = nativeClient.db(dbName);

  // Verify native driver connectivity with a ping command
  await nativeDb.command({ ping: 1 });

  // Ensure unique email index on the users collection using the native driver
  // (using default index name 'email_1' to match Mongoose's unique index)
  const usersCollection = nativeDb.collection('users');
  try {
    await usersCollection.createIndex({ email: 1 }, { unique: true });
  } catch (err) {
    if (err.code === 85 || err.code === 86) {
      const existingIndexes = await usersCollection.indexes();
      const hasUniqueEmail = existingIndexes.some(
        (idx) => idx.key && idx.key.email === 1 && idx.unique === true
      );
      if (!hasUniqueEmail) {
        throw err;
      }
    } else {
      throw err;
    }
  }

  return {
    mongooseConnection: mongoose.connection,
    nativeDb
  };
}

/**
 * Returns the Native MongoDB Db instance.
 */
function getNativeDb() {
  if (!nativeDb) {
    throw new Error('Native MongoDB driver is not connected.');
  }
  return nativeDb;
}

/**
 * Returns the Native MongoDB 'users' collection handle.
 */
function getNativeUsersCollection() {
  return getNativeDb().collection('users');
}

/**
 * Aggregates user counts grouped by role using the Native MongoDB Driver.
 * Safely falls back to null if the native client is not initialized (e.g., unit tests).
 */
async function getUserRoleSummaryNative() {
  if (!nativeDb) {
    return null;
  }

  const pipeline = [
    {
      $group: {
        _id: '$role',
        count: { $sum: 1 }
      }
    }
  ];

  const results = await getNativeUsersCollection().aggregate(pipeline).toArray();
  const summary = {
    totalUsers: 0,
    userCount: 0,
    adminCount: 0
  };

  for (const entry of results) {
    summary.totalUsers += entry.count;
    if (entry._id === 'admin') {
      summary.adminCount = entry.count;
    } else if (entry._id === 'user') {
      summary.userCount = entry.count;
    }
  }

  return summary;
}

/**
 * Checks MongoDB connectivity using the Native MongoDB Driver.
 */
async function pingMongoNative() {
  if (!nativeDb) {
    return false;
  }
  const result = await nativeDb.command({ ping: 1 });
  return result && result.ok === 1;
}

/**
 * Closes both the Native MongoDB Driver and Mongoose connections gracefully.
 */
async function closeMongoDB() {
  if (nativeClient) {
    await nativeClient.close();
    nativeClient = null;
    nativeDb = null;
  }

  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

module.exports = {
  connectMongoDB,
  closeMongoDB,
  getNativeDb,
  getNativeUsersCollection,
  getUserRoleSummaryNative,
  pingMongoNative
};
