// ============================================
// PAYMENT CONTROLLER
// Stripe payment intents + webhooks + saved cards
// ============================================
const stripe = process.env.STRIPE_SECRET_KEY &&
  process.env.STRIPE_SECRET_KEY !== 'skip' &&
  !process.env.STRIPE_SECRET_KEY.includes('your_stripe')
  ? require('stripe')(process.env.STRIPE_SECRET_KEY)
  : null;

const { query } = require('../config/database');

// Get or create a Stripe Customer for this user
const getOrCreateStripeCustomer = async (userId) => {
  const userRes = await query('SELECT stripe_customer_id, email, first_name, last_name FROM users WHERE id = $1', [userId]);
  const user = userRes.rows[0];
  if (!user) throw new Error('User not found');
  if (user.stripe_customer_id) return user.stripe_customer_id;
  const customer = await stripe.customers.create({
    email: user.email,
    name: `${user.first_name} ${user.last_name}`.trim(),
    metadata: { userId },
  });
  await query('UPDATE users SET stripe_customer_id = $1 WHERE id = $2', [customer.id, userId]);
  console.log(`[STRIPE] Created Stripe customer ${customer.id} for user ${userId}`);
  return customer.id;
};

// POST /api/payments/create-intent
const createPaymentIntent = async (req, res, next) => {
  try {
    if (!stripe) {
      return res.status(503).json({ success: false, message: 'Payments not configured yet.' });
    }
    const { orderId, savedPaymentMethodId } = req.body;
    console.log(`[STRIPE] Creating payment intent for order: ${orderId}`);

    const orderRes = await query(
      'SELECT * FROM orders WHERE id = $1 AND user_id = $2',
      [orderId, req.user.id]
    );
    if (orderRes.rows.length === 0) {
      console.log(`[STRIPE] Order not found: ${orderId} for user ${req.user.id}`);
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }
    const order = orderRes.rows[0];
    console.log(`[STRIPE] Creating intent for $${order.total_amount} ${order.currency || 'usd'}`);

    const customerId = await getOrCreateStripeCustomer(req.user.id);

    const intentParams = {
      amount: Math.round(parseFloat(order.total_amount) * 100),
      currency: order.currency?.toLowerCase() || 'usd',
      customer: customerId,
      setup_future_usage: 'off_session',
      metadata: { orderId: order.id, orderNumber: order.order_number, userId: req.user.id },
      automatic_payment_methods: { enabled: true },
    };

    if (savedPaymentMethodId) {
      intentParams.payment_method = savedPaymentMethodId;
      delete intentParams.automatic_payment_methods;
      intentParams.payment_method_types = ['card'];
      console.log(`[STRIPE] Using saved payment method: ${savedPaymentMethodId}`);
    }

    const paymentIntent = await stripe.paymentIntents.create(intentParams);
    console.log(`[STRIPE] Payment intent created: ${paymentIntent.id}`);

    await query(
      'UPDATE orders SET stripe_payment_intent_id = $1 WHERE id = $2',
      [paymentIntent.id, orderId]
    );

    res.json({
      success: true,
      clientSecret: paymentIntent.client_secret,
      publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
    });
  } catch (err) {
    console.error('[STRIPE] createPaymentIntent error:', err.message);
    next(err);
  }
};

// POST /api/payments/webhook — Stripe sends events here
const handleWebhook = async (req, res) => {
  console.log('[WEBHOOK] Received request, headers:', JSON.stringify({
    'stripe-signature': req.headers['stripe-signature'] ? 'present' : 'MISSING',
    'content-type': req.headers['content-type'],
    'content-length': req.headers['content-length'],
  }));

  if (!stripe) {
    console.log('[WEBHOOK] ERROR: Stripe not configured');
    return res.status(503).json({ message: 'Payments not configured yet.' });
  }
  const sig = req.headers['stripe-signature'];
  if (!sig) {
    console.log('[WEBHOOK] ERROR: No stripe-signature header');
    return res.status(400).json({ message: 'Missing stripe-signature header.' });
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
    console.log(`[WEBHOOK] Signature verified. Event type: ${event.type}, ID: ${event.id}`);
  } catch (err) {
    console.error(`[WEBHOOK] Signature verification FAILED: ${err.message}`);
    return res.status(400).json({ message: `Webhook signature failed: ${err.message}` });
  }

  try {
    switch (event.type) {
      case 'payment_intent.succeeded': {
        const pi = event.data.object;
        console.log(`[WEBHOOK] Payment succeeded: ${pi.id}, amount: ${pi.amount}, charge: ${pi.latest_charge}`);
        const result = await query(
          `UPDATE orders SET payment_status = 'paid', status = 'confirmed',
           stripe_charge_id = $1, updated_at = NOW()
           WHERE stripe_payment_intent_id = $2
           RETURNING id`,
          [pi.latest_charge, pi.id]
        );
        if (result.rows.length > 0) console.log(`[WEBHOOK] Order confirmed: ${result.rows[0].id}`);
        else console.log(`[WEBHOOK] WARNING: No order found for payment_intent: ${pi.id}`);
        break;
      }
      case 'payment_intent.payment_failed': {
        const pi = event.data.object;
        const failReason = pi.last_payment_error?.message || 'unknown';
        console.log(`[WEBHOOK] Payment FAILED: ${pi.id}, reason: ${failReason}`);
        await query(
          `UPDATE orders SET payment_status = 'failed', status = 'cancelled', updated_at = NOW()
           WHERE stripe_payment_intent_id = $1`,
          [pi.id]
        );
        break;
      }
      case 'charge.refunded': {
        const charge = event.data.object;
        console.log(`[WEBHOOK] Charge refunded: ${charge.id}`);
        await query(
          `UPDATE orders SET payment_status = 'refunded', status = 'refunded', updated_at = NOW()
           WHERE stripe_charge_id = $1`,
          [charge.id]
        );
        break;
      }
      default:
        console.log(`[WEBHOOK] Unhandled event type: ${event.type}`);
    }
    res.json({ received: true });
  } catch (err) {
    console.error('[WEBHOOK] Processing error:', err);
    res.status(500).json({ message: 'Webhook processing failed.' });
  }
};

module.exports = { createPaymentIntent, handleWebhook };
