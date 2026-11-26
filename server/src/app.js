// Express application: middleware + routes. Exported without listen() so
// tests can start it on a random port.
const express = require('express');
const cors = require('cors');
const { errorHandler } = require('./errors');

const app = express();
app.use(cors());                 // allow the Vite dev client (other port) to call us
app.use(express.json());         // parse JSON request bodies

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.use('/api', require('./routes/auth'));               // /api/auth/*, /api/me
app.use('/api/restaurants', require('./routes/restaurants'));
app.use('/api/orders', require('./routes/orders').router);
app.use('/api', require('./routes/misc'));               // estimate, recommendations, promos, addresses
app.use('/api/owner', require('./routes/owner'));
app.use('/api/rider', require('./routes/rider'));
app.use('/api/admin', require('./routes/admin'));        // reports from db/views.sql + promo CRUD

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use(errorHandler);           // must be last

module.exports = app;
