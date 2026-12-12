// Error helpers.
// Express 5 forwards errors thrown in async route handlers to errorHandler
// automatically, so routes can simply `throw`.

// An error with an HTTP status, thrown by our own validation code.
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Throw 400 if any of the named fields is missing from the request body.
function requireFields(body, fields) {
  const missing = fields.filter((f) => body?.[f] === undefined || body?.[f] === null || body?.[f] === '');
  if (missing.length) throw new HttpError(400, `Missing field(s): ${missing.join(', ')}`);
}

// Parse a positive integer route/query parameter or throw 400.
function toId(value, name = 'id') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Invalid ${name}`);
  return n;
}

// PostgreSQL error codes (SQLSTATE) used below and in the routes.
const PG = { UNIQUE: '23505', FOREIGN_KEY: '23503', CHECK: '23514' };
// wrong type or ENUM value, bad date, number out of range, text too long, missing value
const PG_BAD_VALUE = ['22P02', '22007', '22008', '22003', '22001', '23502'];

// 23503 has two directions: deleting a row that others point at (true here), and
// inserting a row that points at nothing. Only the first names the table it is "still
// referenced from" in its detail text.
const isStillReferenced = (err) => err.code === PG.FOREIGN_KEY && /still referenced/.test(err.detail || '');

// Central error handler: turns errors into JSON responses.
function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  // Business-rule errors raised by our functions/triggers with RAISE EXCEPTION
  // (SQLSTATE P0001) -> 400 Bad Request with the readable message.
  if (err.code === 'P0001') {
    return res.status(400).json({ error: err.message });
  }
  // Constraint errors from PostgreSQL that the client caused.
  if (err.code === PG.UNIQUE) {
    return res.status(409).json({ error: 'Already exists' });
  }
  if (isStillReferenced(err)) {
    return res.status(409).json({ error: 'Cannot delete: other records refer to it' });
  }
  if (err.code === PG.CHECK) {
    return res.status(400).json({ error: `Invalid value: Check constraint '${err.constraint}' is violated.` });
  }
  if (err.code === PG.FOREIGN_KEY || PG_BAD_VALUE.includes(err.code)) {
    return res.status(400).json({ error: `Invalid value: ${err.message}` });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body is not valid JSON' });
  }
  console.error(err);
  return res.status(500).json({ error: 'Internal server error' });
}

module.exports = { HttpError, requireFields, toId, errorHandler, PG, isStillReferenced };
