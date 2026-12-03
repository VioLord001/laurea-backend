const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth.middleware');
const { query } = require('../config/database');

// ── Addresses ────────────────────────────────────────────────────────────────

// GET saved addresses
router.get('/addresses', protect, async (req, res) => {
  try {
    const result = await query(
      'SELECT * FROM addresses WHERE user_id = $1 ORDER BY is_default DESC, created_at DESC',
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
      await query('UPDATE addresses SET is_default = false WHERE user_id = $1', [req.user.id]);
    }
    const result = await query(
      `INSERT INTO addresses (user_id, first_name, last_name, phone, address_line1, city, state, postal_code, country, is_default)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [req.user.id, firstName, lastName, phone, address, city, state, zip, country, isDefault || false]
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
    await query('DELETE FROM addresses WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Failed to delete address' });
  }
});

// ── Saved Payment Methods (Stripe) ───────────────────────────────────────────

// GET saved cards
router.get('/payment-methods', protect, async (req, res) => {
  try {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey || secretKey === 'skip') {
      return res.json({ success: true, paymentMethods: [] });
    }
    const stripe = require('stripe')(secretKey);
    const userRes = await query('SELECT stripe_customer_id FROM users WHERE id = $1', [req.user.id]);
    const customerId = userRes.rows[0]?.stripe_customer_id;
    if (!customerId) return res.json({ success: true, paymentMethods: [] });
    const methods = await stripe.paymentMethods.list({ customer: customerId, type: 'card' });
    const formatted = methods.data.map(pm => ({
      id: pm.id,
      brand: pm.card.brand,
      last4: pm.card.last4,
      exp_month: pm.card.exp_month,
      exp_year: pm.card.exp_year,
    }));
    res.json({ success: true, paymentMethods: formatted });
  } catch (err) {
    console.error('[PAYMENT METHODS] Error:', err.message);
    res.json({ success: true, paymentMethods: [] });
  }
});

// DELETE a saved card
router.delete('/payment-methods/:pmId', protect, async (req, res) => {
  try {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey) return res.status(400).json({ success: false, message: 'Not configured' });
    const stripe = require('stripe')(secretKey);
    await stripe.paymentMethods.detach(req.params.pmId);
    res.json({ success: true });
  } catch (err) {
    console.error('[PAYMENT METHODS] Delete error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to remove card' });
  }
});

module.exports = router;
