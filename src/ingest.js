/**
 * USDA FoodData Central ingestion script.
 *
 * Pulls every food from the FDC /foods/list endpoint (all data types)
 * and stores foods + nutrients in the local SQLite database.
 *
 * Rate limit: 1,000 req/hour per IP  →  ~3,700 ms between requests.
 * DEMO_KEY is much stricter (30 req/hour); get a real key at
 * https://fdc.nal.usda.gov/api-key-signup/
 */

require('dotenv').config();
const axios = require('axios');
const { getDb } = require('./database');

const API_BASE = 'https://api.nal.usda.gov/fdc/v1';
const PAGE_SIZE = 200; // max allowed by the API

// All available FDC data types (ascending size order)
const DATA_TYPES = ['Foundation', 'SR Legacy', 'Survey (FNDDS)', 'Branded'];

// Module-level state so the HTTP routes can start/stop/query ingestion
let isIngesting = false;
let shouldStop = false;
let currentDataType = null;

// ─── Helpers ────────────────────────────────────────────────────────────────

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(url, params, retries = 4) {
  let lastErr;
  let wait = 2000;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await axios.get(url, { params, timeout: 30_000 });
      return res.data;
    } catch (err) {
      lastErr = err;
      const status = err.response?.status;
      // 429 = rate-limited, 5xx = server error – retry; 4xx others = fatal
      if (status && status < 500 && status !== 429) throw err;
      if (attempt < retries) {
        console.warn(`  Attempt ${attempt + 1} failed (${status ?? err.message}), retrying in ${wait / 1000}s…`);
        await delay(wait);
        wait *= 2;
      }
    }
  }
  throw lastErr;
}

// ─── Database helpers ────────────────────────────────────────────────────────

function upsertFood(db, food) {
  db.prepare(`
    INSERT OR REPLACE INTO foods (
      fdc_id, description, data_type, publication_date,
      brand_owner, brand_name, ingredients, serving_size,
      serving_size_unit, food_category, raw_data, updated_at
    ) VALUES (
      @fdc_id, @description, @data_type, @publication_date,
      @brand_owner, @brand_name, @ingredients, @serving_size,
      @serving_size_unit, @food_category, @raw_data, CURRENT_TIMESTAMP
    )
  `).run({
    fdc_id:            food.fdcId,
    description:       food.description,
    data_type:         food.dataType,
    publication_date:  food.publicationDate ?? null,
    brand_owner:       food.brandOwner ?? null,
    brand_name:        food.brandName  ?? null,
    ingredients:       food.ingredients ?? null,
    serving_size:      food.servingSize ?? null,
    serving_size_unit: food.servingSizeUnit ?? null,
    food_category:
      food.foodCategory ??
      food.wweiaFoodCategory?.wweiaFoodCategoryDescription ??
      null,
    raw_data: JSON.stringify(food),
  });
}

function upsertNutrients(db, fdcId, nutrients) {
  if (!nutrients?.length) return;
  db.prepare('DELETE FROM nutrients WHERE fdc_id = ?').run(fdcId);
  const stmt = db.prepare(`
    INSERT INTO nutrients (fdc_id, nutrient_id, name, unit_name, amount)
    VALUES (@fdc_id, @nutrient_id, @name, @unit_name, @amount)
  `);
  for (const n of nutrients) {
    stmt.run({
      fdc_id:      fdcId,
      nutrient_id: n.nutrient?.id   ?? n.nutrientId ?? null,
      name:        n.nutrient?.name ?? n.name       ?? null,
      unit_name:   n.nutrient?.unitName ?? n.unitName ?? null,
      amount:      n.amount ?? null,
    });
  }
}

function getProgress(db, dataType) {
  return db.prepare('SELECT * FROM ingest_progress WHERE data_type = ?').get(dataType);
}

function setProgress(db, dataType, fields) {
  const exists = getProgress(db, dataType);
  if (!exists) {
    db.prepare(`
      INSERT INTO ingest_progress
        (data_type, last_page, total_pages, items_fetched, status,
         started_at, updated_at, error_message)
      VALUES
        (@data_type, @last_page, 0, @items_fetched, @status,
         CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, NULL)
    `).run({ data_type: dataType, last_page: 0, items_fetched: 0, status: 'running', ...fields });
  } else {
    const cols = Object.keys(fields).map((k) => `${k} = @${k}`).join(', ');
    db.prepare(`
      UPDATE ingest_progress
         SET ${cols}, updated_at = CURRENT_TIMESTAMP
       WHERE data_type = @data_type
    `).run({ data_type: dataType, ...fields });
  }
}

// ─── Core ingestion ──────────────────────────────────────────────────────────

async function ingestDataType(db, apiKey, dataType, requestDelayMs) {
  const prev = getProgress(db, dataType);
  if (prev?.status === 'completed') {
    console.log(`[${dataType}] Already completed – skipping.`);
    return;
  }

  const resumePage = (prev?.last_page ?? 0) + 1;
  console.log(`[${dataType}] Starting from page ${resumePage}…`);
  setProgress(db, dataType, { status: 'running', last_page: resumePage - 1, items_fetched: prev?.items_fetched ?? 0 });
  currentDataType = dataType;

  try {
    let page = resumePage;
    let fetched = prev?.items_fetched ?? 0;

    while (!shouldStop) {
      console.log(`[${dataType}] Fetching page ${page} (${fetched} foods so far)…`);

      let foods;
      try {
        foods = await fetchWithRetry(`${API_BASE}/foods/list`, {
          api_key:    apiKey,
          dataType,
          pageSize:   PAGE_SIZE,
          pageNumber: page,
        });
      } catch (err) {
        const msg = err.response?.data?.message ?? err.message;
        console.error(`[${dataType}] Fatal error on page ${page}: ${msg}`);
        setProgress(db, dataType, { status: 'error', error_message: msg });
        throw err;
      }

      if (!Array.isArray(foods) || foods.length === 0) break;

      // Persist in a single transaction for speed
      db.transaction(() => {
        for (const food of foods) {
          upsertFood(db, food);
          if (food.foodNutrients?.length) upsertNutrients(db, food.fdcId, food.foodNutrients);
        }
      })();

      fetched += foods.length;
      setProgress(db, dataType, { last_page: page, items_fetched: fetched });
      console.log(`[${dataType}] Saved page ${page} (${foods.length} foods). Running total: ${fetched}`);

      if (foods.length < PAGE_SIZE) break; // last page
      page++;

      // Respect rate limit between pages
      await delay(requestDelayMs);
    }

    if (!shouldStop) {
      setProgress(db, dataType, { status: 'completed', completed_at: new Date().toISOString() });
      console.log(`[${dataType}] Completed (${fetched} foods).`);
    } else {
      setProgress(db, dataType, { status: 'paused' });
      console.log(`[${dataType}] Paused at page ${page}.`);
    }
  } finally {
    currentDataType = null;
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Start ingestion in the background. Returns immediately.
 * @param {string} apiKey    - USDA API key
 * @param {string[]} types   - subset of DATA_TYPES to ingest
 * @param {number} delayMs   - ms between requests (default 3700 ≈ 1000 req/hr)
 */
async function startIngestion(apiKey, types = DATA_TYPES, delayMs = 3700) {
  if (isIngesting) throw new Error('Ingestion is already running.');
  isIngesting = true;
  shouldStop  = false;
  const db    = getDb();

  (async () => {
    try {
      for (const dt of types) {
        if (shouldStop) break;
        await ingestDataType(db, apiKey, dt, delayMs);
      }
    } catch (err) {
      console.error('Ingestion stopped with error:', err.message);
    } finally {
      isIngesting = false;
    }
  })();
}

function stopIngestion() {
  shouldStop = true;
}

function getIngestionStatus() {
  const db       = getDb();
  const progress = db.prepare('SELECT * FROM ingest_progress ORDER BY rowid').all();
  return { isIngesting, currentDataType, progress };
}

module.exports = { startIngestion, stopIngestion, getIngestionStatus, DATA_TYPES };

// ─── CLI entry point ─────────────────────────────────────────────────────────
if (require.main === module) {
  require('../src/database').initDatabase();
  const apiKey = process.env.USDA_API_KEY || 'DEMO_KEY';
  console.log(`Starting ingestion with API key: ${apiKey === 'DEMO_KEY' ? 'DEMO_KEY (rate-limited)' : '***'}`);
  console.log('Data types:', DATA_TYPES.join(', '));

  startIngestion(apiKey).then(() => {
    // The async task runs in the background; wait for it to finish
    const poll = setInterval(() => {
      const { isIngesting } = getIngestionStatus();
      if (!isIngesting) {
        console.log('All ingestion complete.');
        clearInterval(poll);
        process.exit(0);
      }
    }, 5000);
  });
}
