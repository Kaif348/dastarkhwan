// Shared order-status logic for owners and riders.
const { query } = require('../db');

// Try to give the order a rider with the assign_rider function.
// "No rider available right now" is NOT an error for the caller: the order
// keeps rider_id = NULL and we try again on the next status change.
// Returns { rider_id, note }.
async function tryAssignRider(orderId) {
  try {
    const [row] = await query('SELECT assign_rider($1) AS rider_id', [orderId]);
    return { rider_id: row.rider_id, note: `Rider ${row.rider_id} assigned` };
  } catch (err) {
    if (err.code === 'P0001' && /No rider available/.test(err.message)) {
      return { rider_id: null, note: 'No rider free right now; will retry on the next status change' };
    }
    throw err;
  }
}

// Change status. The BEFORE UPDATE trigger enforces the state machine and
// raises an exception on an illegal jump (-> HTTP 400 via errorHandler).
async function setStatus(orderId, status) {
  await query('UPDATE orders SET status = $1 WHERE order_id = $2', [status, orderId]);
}

module.exports = { tryAssignRider, setStatus };
