// Vercel serverless function: the whole Express app behind /api/*.
// vercel.json sends every /api request here; Express sees the original URL, so all routes
// work exactly as they do with `npm start`. An Express app is a (req, res) function, which
// is what Vercel expects; it must not call listen().
module.exports = require('../server/src/app');
