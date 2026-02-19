const Database = require('better-sqlite3');
const path = require('path');

let db;

function getDb() {
  if (!db) {
    db = new Database(path.join(__dirname, '..', 'foods.db'));
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('cache_size = -64000'); // 64 MB cache
  }
  return db;
}

function initDatabase() {
  const db = getDb();

  db.exec(`
    CREATE TABLE IF NOT EXISTS foods (
      fdc_id        INTEGER PRIMARY KEY,
      description   TEXT    NOT NULL,
      data_type     TEXT,
      publication_date TEXT,
      brand_owner   TEXT,
      brand_name    TEXT,
      ingredients   TEXT,
      serving_size  REAL,
      serving_size_unit TEXT,
      food_category TEXT,
      raw_data      TEXT,
      created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS nutrients (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      fdc_id       INTEGER NOT NULL,
      nutrient_id  INTEGER,
      name         TEXT,
      unit_name    TEXT,
      amount       REAL,
      FOREIGN KEY (fdc_id) REFERENCES foods(fdc_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ingest_progress (
      data_type      TEXT PRIMARY KEY,
      last_page      INTEGER DEFAULT 0,
      total_pages    INTEGER DEFAULT 0,
      items_fetched  INTEGER DEFAULT 0,
      status         TEXT    DEFAULT 'pending',
      started_at     DATETIME,
      completed_at   DATETIME,
      updated_at     DATETIME DEFAULT CURRENT_TIMESTAMP,
      error_message  TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_foods_description   ON foods(description);
    CREATE INDEX IF NOT EXISTS idx_foods_data_type     ON foods(data_type);
    CREATE INDEX IF NOT EXISTS idx_foods_food_category ON foods(food_category);
    CREATE INDEX IF NOT EXISTS idx_foods_brand_owner   ON foods(brand_owner);
    CREATE INDEX IF NOT EXISTS idx_nutrients_fdc_id    ON nutrients(fdc_id);
  `);

  console.log('Database initialized at foods.db');
  return db;
}

module.exports = { getDb, initDatabase };
