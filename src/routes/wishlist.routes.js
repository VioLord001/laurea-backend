const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth.middleware');
const { query } = require('../config/database');

// GET /api/wishlist
router.get('/', protect, async (req, res, next) => {
  try {
    const result = await query(
      `SELECT w.id, w.created_at, p.id as product_id, p.name, p.price, p.slug,
       p.compare_price, pi.url as image_url
       FROM wishlists w
       JOIN products p ON w.product_id = p.id
       LEFT JOIN product_images pi ON pi.product_id = p.id AND pi.is_primary = true
       WHERE w.user_id = $1 ORDER BY w.created_at DESC`,
      [req.user.id]
    );
    res.json({ success: true, items: result.rows });
  } catch (err) { next(err); }
});

// POST /api/wishlist/:productId
router.post('/:productId', protect, async (req, res, next) => {
  try {
    const existing = await query(
      'SELECT id FROM wishlists WHERE user_id = $1 AND product_id = $2',
      [req.user.id, req.params.productId]
    );
    if (existing.rows.length > 0) {
      await query('DELETE FROM wishlists WHERE user_id = $1 AND product_id = $2',
        [req.user.id, req.params.productId]);
      return res.json({ success: true, action: 'removed' });
    }
    await query('INSERT INTO wishlists (user_id, product_id) VALUES ($1, $2)',
      [req.user.id, req.params.productId]);
    res.json({ success: true, action: 'added' });
  } catch (err) { next(err); }
});

// DELETE /api/wishlist/:productId
router.delete('/:productId', protect, async (req, res, next) => {
  try {
    await query('DELETE FROM wishlists WHERE user_id = $1 AND product_id = $2',
      [req.user.id, req.params.productId]);
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
