const fs = require('fs');
const fsPromises = require('fs/promises');
const path = require('path');
const { Readable, Transform, Writable } = require('stream');
const { pipeline } = require('stream/promises');
const { writeJsonFileAsync } = require('./fileHandler');

const CSV_HEADER = 'id,user_id,action,category,description,timestamp\n';

/**
 * Escapes a single cell value for RFC 4180 CSV formatting.
 */
function escapeCsvCell(value) {
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Readable stream that emits SQLite activity record objects one at a time.
 */
class ActivityReadableStream extends Readable {
  constructor(records = []) {
    super({ objectMode: true });
    this.records = Array.isArray(records) ? records : [];
    this.index = 0;
  }

  _read() {
    if (this.index < this.records.length) {
      this.push(this.records[this.index]);
      this.index += 1;
    } else {
      this.push(null);
    }
  }
}

/**
 * Transform stream that converts activity objects into CSV lines.
 * Only whitelisted non-sensitive fields are serialized (never passwords or JWTs).
 */
class CsvActivityTransformStream extends Transform {
  constructor() {
    super({ writableObjectMode: true, readableObjectMode: false });
    this.headerSent = false;
  }

  _transform(record, encoding, callback) {
    try {
      let chunk = '';
      if (!this.headerSent) {
        chunk += CSV_HEADER;
        this.headerSent = true;
      }

      const row = [
        escapeCsvCell(record.id),
        escapeCsvCell(record.user_id),
        escapeCsvCell(record.action),
        escapeCsvCell(record.category),
        escapeCsvCell(record.description),
        escapeCsvCell(record.timestamp)
      ].join(',');

      chunk += `${row}\n`;
      callback(null, chunk);
    } catch (err) {
      callback(err);
    }
  }

  _flush(callback) {
    // Ensure empty exports still output the CSV header row
    if (!this.headerSent) {
      this.push(CSV_HEADER);
      this.headerSent = true;
    }
    callback();
  }
}

/**
 * Writable stream that writes CSV chunks to a file stream and optionally to an HTTP response stream.
 */
class CsvDualWritableStream extends Writable {
  constructor({ filePath, responseStream = null }) {
    super();
    this.fileStream = fs.createWriteStream(filePath, { encoding: 'utf8' });
    this.responseStream = responseStream;
    this.bytesWritten = 0;

    this.fileError = null;
    this.fileStream.on('error', (err) => {
      this.fileError = err;
      this.destroy(err);
    });
  }

  _write(chunk, encoding, callback) {
    if (this.fileError) {
      return callback(this.fileError);
    }

    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding);
    this.bytesWritten += buffer.length;

    const writeToResponse = () => {
      if (!this.responseStream) {
        return callback();
      }
      const canContinueRes = this.responseStream.write(buffer);
      if (canContinueRes) {
        return callback();
      }
      this.responseStream.once('drain', callback);
    };

    const canContinueFile = this.fileStream.write(buffer);
    if (canContinueFile) {
      return writeToResponse();
    }
    this.fileStream.once('drain', writeToResponse);
  }

  _final(callback) {
    this.fileStream.end(() => {
      if (this.fileError) {
        return callback(this.fileError);
      }
      if (this.responseStream && typeof this.responseStream.end === 'function') {
        this.responseStream.end(callback);
      } else {
        callback();
      }
    });
  }

  _destroy(err, callback) {
    if (this.fileStream && !this.fileStream.destroyed) {
      this.fileStream.destroy();
    }
    callback(err);
  }
}

/**
 * Exports SQLite activity records to CSV using Readable, Transform, and Writable streams.
 * Also saves an asynchronous JSON export summary via fs.promises.
 */
async function exportActivityLogsAsCsv({ records, outputFilePath, responseStream = null }) {
  await fsPromises.mkdir(path.dirname(outputFilePath), { recursive: true });

  const readableStream = new ActivityReadableStream(records);
  const transformStream = new CsvActivityTransformStream();
  const writableStream = new CsvDualWritableStream({
    filePath: outputFilePath,
    responseStream
  });

  await pipeline(readableStream, transformStream, writableStream);

  // Record export summary asynchronously using fs.promises.writeFile
  const summaryPath = path.join(path.dirname(outputFilePath), 'latest-export-summary.json');
  await writeJsonFileAsync(summaryPath, {
    exportedAt: new Date().toISOString(),
    recordCount: records.length,
    bytesWritten: writableStream.bytesWritten,
    csvFile: path.basename(outputFilePath)
  });

  return {
    recordCount: records.length,
    bytesWritten: writableStream.bytesWritten,
    outputFilePath,
    summaryPath
  };
}

module.exports = {
  CSV_HEADER,
  escapeCsvCell,
  ActivityReadableStream,
  CsvActivityTransformStream,
  CsvDualWritableStream,
  exportActivityLogsAsCsv
};
