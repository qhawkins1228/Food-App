const express = require('express');
const { startIngestion, stopIngestion, getIngestionStatus, DATA_TYPES } = require('../ingest');

const router = express.Router();

// GET /api/ingest/status
router.get('/status', (_req, res) => {
  try {
    res.json(getIngestionStatus());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/ingest/start
// Body (all optional):
//   apiKey    – USDA API key (falls back to USDA_API_KEY env var, then DEMO_KEY)
//   dataTypes – array of data type strings to ingest (default: all four)
//   delayMs   – ms between API requests (default 3700 ≈ 1000 req/hr cap)
router.post('/start', (req, res) => {
  try {
    const apiKey    = req.body.apiKey    || process.env.USDA_API_KEY || 'DEMO_KEY';
    const dataTypes = req.body.dataTypes || DATA_TYPES;
    const delayMs   = req.body.delayMs   ?? 3700;

    if (!Array.isArray(dataTypes) || dataTypes.length === 0) {
      return res.status(400).json({ error: 'dataTypes must be a non-empty array' });
    }

    const invalid = dataTypes.filter((t) => !DATA_TYPES.includes(t));
    if (invalid.length) {
      return res.status(400).json({ error: `Unknown data types: ${invalid.join(', ')}`, valid: DATA_TYPES });
    }

    // startIngestion() returns immediately; the work happens in the background
    startIngestion(apiKey, dataTypes, delayMs);

    res.json({
      message:   'Ingestion started',
      apiKey:    apiKey === 'DEMO_KEY' ? 'DEMO_KEY (rate-limited to ~30 req/hr)' : '(custom key)',
      dataTypes,
      delayMs,
    });
  } catch (err) {
    // e.g. "Ingestion is already running"
    res.status(409).json({ error: err.message });
  }
});

// POST /api/ingest/stop
router.post('/stop', (_req, res) => {
  stopIngestion();
  res.json({ message: 'Stop signal sent; ingestion will pause after the current page completes.' });
});

// GET /api/ingest/data-types  – return the list of valid data type strings
router.get('/data-types', (_req, res) => {
  res.json({ dataTypes: DATA_TYPES });
});

module.exports = router;
