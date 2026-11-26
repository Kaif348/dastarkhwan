// Shared order-status logic for owners and riders.
const { query, withConnection } = require('../db');

// Try to give the order a rider with the assign_rider procedure.
// "No rider available right now" is NOT an error for the caller: the order
// keeps rider_id = NULL and we try again on the next status change.
// Returns { rider_id, note }.
async function tryAssignRider(orderId) {
  try {
    const riderId = await withConnection(async (conn) => {
      await conn.query('CALL assign_rider(?, @rid)', [orderId]);
      const [[row]] = await conn.query('SELECT @rid AS rider_id');
      return row.rider_id;
    });
    return { rider_id: riderId, note: `Rider ${riderId} assigned` };
  } catch (err) {
    if (err.sqlState === '45000' && /No rider available/.test(err.sqlMessage || '')) {
      return { rider_id: null, note: 'No rider free right now; will retry on the next status change' };
    }
    throw err;
  }
}

// Change status. The BEFORE UPDATE trigger enforces the state machine and
// SIGNALs on an illegal jump (-> HTTP 400 via errorHandler).
async function setStatus(orderId, status) {
  await query('UPDATE orders SET status = ? WHERE order_id = ?', [status, orderId]);
}

module.exports = { tryAssignRider, setStatus };
