const express = require('express');
const fs      = require('fs');
const path    = require('path');
const { getDb } = require('../database');

const router = express.Router();

// GET /api/stats
router.get('/', (_req, res) => {
  try {
    const db = getDb();

    const totalFoods     = db.prepare('SELECT COUNT(*) AS n FROM foods').get().n;
    const totalNutrients = db.prepare('SELECT COUNT(*) AS n FROM nutrients').get().n;
    const byDataType     = db.prepare(`
      SELECT data_type, COUNT(*) AS count
        FROM foods
       GROUP BY data_type
       ORDER BY count DESC
    `).all();

    const dbPath = path.join(__dirname, '..', '..', 'foods.db');
    let dbSizeBytes = 0;
    try { dbSizeBytes = fs.statSync(dbPath).size; } catch (_) {}

    res.json({
      totalFoods,
      totalNutrients,
      byDataType,
      dbSizeMb: (dbSizeBytes / 1024 / 1024).toFixed(2),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
