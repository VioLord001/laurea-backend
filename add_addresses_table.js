// Run this once to create the user_addresses table
// cd ~/laurea-backend && node src/migrations/add_addresses_table.js
const { query } = require('./src/config/database');

async function run() {
  await query(`
    CREATE TABLE IF NOT EXISTS user_addresses (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      first_name VARCHAR(100),
      last_name VARCHAR(100),
      email VARCHAR(255),
      phone VARCHAR(50),
      address TEXT,
      city VARCHAR(100),
      state VARCHAR(100),
      zip VARCHAR(20),
      country VARCHAR(10),
      is_default BOOLEAN DEFAULT false,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);
  console.log('user_addresses table created');
  process.exit(0);
}
run().catch(e => { console.error(e); process.exit(1); });
