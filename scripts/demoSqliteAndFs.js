const fsPromises = require('fs/promises');
const path = require('path');
const { initSQLite, closeSQLite } = require('../config/sqlite');
const {
  createActivityLog,
  getActivityLogById,
  getActivityLogs,
  updateActivityLog,
  deleteActivityLogById,
  getAllActivityTypes
} = require('../models/activityModel');
const {
  appendActivityEventAsync,
  readActivityEventsAsync,
  readJsonFileAsync
} = require('../utils/fileHandler');
const { exportActivityLogsAsCsv } = require('../utils/csvStreamExporter');

/**
 * Demonstrates SQLite table creation, constraints, JOINs, parameterized CRUD,
 * async fs file handling, and Readable/Transform/Writable CSV stream export.
 */
async function runDemo() {
  const demoDir = path.resolve(__dirname, '..', 'logs', 'demo');
  const demoDbPath = path.join(demoDir, 'demo_audit.db');
  const demoLogPath = path.join(demoDir, 'demo_events.log');
  const demoCsvPath = path.join(demoDir, 'demo_export.csv');

  try {
    console.log('1. Initializing SQLite database with PK, CHECK, and FOREIGN KEY constraints...');
    await initSQLite(demoDbPath);

    const types = await getAllActivityTypes();
    console.log(`   Seeded ${types.length} activity_types lookup rows.`);

    console.log('2. Testing Foreign Key constraint (invalid action should fail)...');
    try {
      await createActivityLog('demo-user-1', 'INVALID_ACTION_CODE');
      throw new Error('Expected FK constraint error did not occur.');
    } catch (fkErr) {
      console.log(`   FK constraint blocked invalid action as expected: ${fkErr.code}`);
    }

    console.log('3. Demonstrating SQLite CRUD (CREATE, READ with JOIN, UPDATE, DELETE)...');
    const created1 = await createActivityLog('676f10000000000000000001', 'USER_REGISTER');
    const created2 = await createActivityLog('676f10000000000000000001', 'USER_LOGIN');
    console.log('   CREATE:', created1);

    const joinedRows = await getActivityLogs({ userId: '676f10000000000000000001' });
    console.log(`   READ (INNER JOIN): found ${joinedRows.length} joined rows.`);

    const updated = await updateActivityLog(created2.id, { action: 'PROFILE_UPDATE' });
    console.log('   UPDATE:', updated);

    const fetchedOne = await getActivityLogById(created2.id);
    console.log('   READ single after update:', fetchedOne.action, '-', fetchedOne.description);

    const deleted = await deleteActivityLogById(created2.id);
    console.log('   DELETE:', deleted ? `Deleted row id ${created2.id}` : 'Not found');

    console.log('4. Demonstrating async fs file append & read (sanitized, no tokens/passwords)...');
    await appendActivityEventAsync(
      {
        userId: created1.user_id,
        action: created1.action,
        password: 'should_never_be_logged',
        token: 'should_never_be_logged'
      },
      demoLogPath
    );
    const fileEvents = await readActivityEventsAsync(demoLogPath);
    console.log('   Read async log entries:', fileEvents);

    console.log('5. Demonstrating CSV export with Readable, Transform, and Writable streams...');
    const exportRecords = await getActivityLogs({ limit: 50 });
    const exportResult = await exportActivityLogsAsCsv({
      records: exportRecords,
      outputFilePath: demoCsvPath
    });
    console.log('   CSV export complete:', exportResult);

    const csvText = await fsPromises.readFile(demoCsvPath, 'utf8');
    console.log('   Exported CSV content:\n' + csvText);

    const summary = await readJsonFileAsync(exportResult.summaryPath);
    console.log('   Export summary JSON read asynchronously:', summary);
  } finally {
    await closeSQLite();
  }
}

runDemo().catch((err) => {
  console.error('Demo failed:', err);
  process.exit(1);
});
