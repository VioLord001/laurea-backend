const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth.middleware');
const { query } = require('../config/database');

// GET saved addresses
router.get('/addresses', protect, async (req, res) => {
  try {
    const result = await query(
      'SELECT * FROM user_addresses WHERE user_id = $1 ORDER BY is_default DESC, created_at DESC',
      [req.user.id]
    );
    res.json({ success: true, addresses: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Failed to fetch addresses' });
  }
});

// POST save a new address
router.post('/addresses', protect, async (req, res) => {
  const { firstName, lastName, email, phone, address, city, state, zip, country, isDefault } = req.body;
  try {
    if (isDefault) {
      await query('UPDATE user_addresses SET is_default = false WHERE user_id = $1', [req.user.id]);
    }
    const result = await query(
      `INSERT INTO user_addresses (user_id, first_name, last_name, email, phone, address, city, state, zip, country, is_default)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [req.user.id, firstName, lastName, email, phone, address, city, state, zip, country, isDefault || false]
    );
    res.json({ success: true, address: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Failed to save address' });
  }
});

// DELETE an address
router.delete('/addresses/:id', protect, async (req, res) => {
  try {
    await query('DELETE FROM user_addresses WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Failed to delete address' });
  }
});

module.exports = router;
