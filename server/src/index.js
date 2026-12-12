// Entry point for local use: `npm start`. On Vercel api/index.js takes its place.
require('./db');                  // loads server/.env before the app reads its settings
const app = require('./app');

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`Food delivery API listening on http://localhost:${port}`);
});
