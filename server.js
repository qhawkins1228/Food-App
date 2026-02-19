require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const path    = require('path');

const { initDatabase } = require('./src/database');

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Initialize SQLite database on startup
initDatabase();

// REST API routes
app.use('/api/foods',  require('./src/routes/foods'));
app.use('/api/ingest', require('./src/routes/ingest'));
app.use('/api/stats',  require('./src/routes/stats'));

// Serve the web UI for every non-API route
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\nUSDA Food Database running → http://localhost:${PORT}\n`);
  console.log('REST API:');
  console.log('  GET  /api/foods                – list / search foods');
  console.log('  GET  /api/foods/:fdcId          – food detail + nutrients');
  console.log('  GET  /api/stats                 – database statistics');
  console.log('  POST /api/ingest/start          – start data ingestion');
  console.log('  GET  /api/ingest/status         – ingestion progress');
  console.log('  POST /api/ingest/stop           – pause ingestion');
  console.log('  GET  /api/ingest/data-types     – valid data type names\n');
});
