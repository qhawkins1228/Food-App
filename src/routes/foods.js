const express = require('express');
const { getDb } = require('../database');

const router = express.Router();

// ── GET /api/foods ────────────────────────────────────────────────────────────
// Query params:
//   q        – substring search in description (case-insensitive)
//   dataType – exact match (Foundation | SR Legacy | Survey (FNDDS) | Branded)
//   category – substring search in food_category
//   brand    – substring search in brand_owner
//   page     – 1-based page number (default 1)
//   limit    – results per page, max 200 (default 50)
router.get('/', (req, res) => {
  try {
    const db = getDb();
    const { q, dataType, category, brand } = req.query;
    const page  = Math.max(1, parseInt(req.query.page  ?? 1));
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit ?? 50)));
    const offset = (page - 1) * limit;

    const where  = [];
    const params = {};

    if (q)        { where.push("description   LIKE @q");        params.q        = `%${q}%`;        }
    if (dataType) { where.push("data_type      =    @dataType"); params.dataType = dataType;        }
    if (category) { where.push("food_category  LIKE @category"); params.category = `%${category}%`; }
    if (brand)    { where.push("brand_owner    LIKE @brand");    params.brand    = `%${brand}%`;    }

    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const { count } = db.prepare(`SELECT COUNT(*) AS count FROM foods ${clause}`).get(params);
    const foods     = db.prepare(`
      SELECT fdc_id, description, data_type, publication_date,
             brand_owner, brand_name, food_category,
             serving_size, serving_size_unit
        FROM foods ${clause}
       ORDER BY description
       LIMIT @limit OFFSET @offset
    `).all({ ...params, limit, offset });

    res.json({
      total: count,
      page,
      limit,
      pages: Math.ceil(count / limit),
      foods,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/foods/:fdcId ─────────────────────────────────────────────────────
router.get('/:fdcId', (req, res) => {
  try {
    const db   = getDb();
    const food = db.prepare('SELECT * FROM foods WHERE fdc_id = ?').get(req.params.fdcId);

    if (!food) return res.status(404).json({ error: 'Food not found' });

    const nutrients = db
      .prepare('SELECT nutrient_id, name, unit_name, amount FROM nutrients WHERE fdc_id = ? ORDER BY name')
      .all(req.params.fdcId);

    res.json({
      ...food,
      raw_data:  food.raw_data ? JSON.parse(food.raw_data) : null,
      nutrients,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
