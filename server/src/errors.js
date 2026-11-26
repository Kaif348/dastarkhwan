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

// Central error handler: turns errors into JSON responses.
function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  // Business-rule errors raised by our procedures/triggers with
  // SIGNAL SQLSTATE '45000' -> 400 Bad Request with the readable message.
  if (err.sqlState === '45000') {
    return res.status(400).json({ error: err.sqlMessage || err.message });
  }
  // Constraint errors from MySQL that the client caused.
  if (err.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ error: 'Already exists' });
  }
  if (err.code === 'ER_ROW_IS_REFERENCED_2') {
    return res.status(409).json({ error: 'Cannot delete: other records refer to it' });
  }
  if (err.code === 'ER_CHECK_CONSTRAINT_VIOLATED' || err.code === 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD'
      || err.code === 'WARN_DATA_TRUNCATED' || err.code === 'ER_INVALID_JSON_TEXT_IN_PARAM') {
    return res.status(400).json({ error: 'Invalid value: ' + (err.sqlMessage || err.message) });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body is not valid JSON' });
  }
  console.error(err);
  return res.status(500).json({ error: 'Internal server error' });
}

module.exports = { HttpError, requireFields, toId, errorHandler };
