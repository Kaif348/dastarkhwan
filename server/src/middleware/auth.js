// Authentication (who are you?) and authorization (are you allowed?).
const jwt = require('jsonwebtoken');

// Create a signed token holding the user's id, role and linked record ids.
// The server can trust these values later because only it knows JWT_SECRET.
// A customer IS a users row (DECISIONS D30), so their customer_id is their
// user_id; orders.customer_id and addresses.customer_id hold that value.
function signToken(user) {
  const payload = {
    user_id: user.user_id,
    email: user.email,
    role: user.role,
    customer_id: user.role === 'customer' ? user.user_id : null,
    restaurant_id: user.restaurant_id,
    rider_id: user.rider_id,
  };
  return jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '8h' });
}

// Require a valid "Authorization: Bearer <token>" header; puts the payload in req.user.
function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Login required' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// Allow only the given roles, e.g. requireRole('owner') or requireRole('owner', 'admin').
// Must run after authenticate.
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: `Forbidden: requires role ${roles.join(' or ')}` });
    }
    return next();
  };
}

module.exports = { signToken, authenticate, requireRole };
