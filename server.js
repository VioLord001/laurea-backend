const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const dotenv = require('dotenv');
dotenv.config();

const app = express();
app.set('trust proxy', true);

const allowedOrigins = [
  'https://laureafashionhouse.com',
  'https://www.laureafashionhouse.com',
  'http://localhost:3000'
];

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(null, true);
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: { success: false, message: 'Too many requests, please try again later.' }
});
app.use('/api/', limiter);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { success: false, message: 'Too many login attempts, please try again in 15 minutes.' }
});
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);

app.use('/api/payments/webhook', express.raw({ type: 'application/json' }));
app.use(compression());
app.use(morgan('combined'));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'Laurea Fashion House API',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV
  });
});

// Stripe diagnostic — shows mode & config status WITHOUT exposing keys
app.get('/api/stripe-status', (req, res) => {
  const secretKey = process.env.STRIPE_SECRET_KEY || '';
  const pubKey = process.env.STRIPE_PUBLISHABLE_KEY || '';
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || '';
  const isConfigured = secretKey && secretKey !== 'skip' && !secretKey.includes('your_stripe');
  let mode = 'not_configured';
  if (isConfigured) {
    if (secretKey.startsWith('sk_live_') || secretKey.startsWith('rk_live_')) mode = 'LIVE';
    else if (secretKey.startsWith('sk_test_') || secretKey.startsWith('rk_test_')) mode = 'TEST';
    else mode = 'unknown_format';
  }
  res.json({
    stripe_configured: isConfigured,
    mode,
    secret_key_prefix: secretKey ? secretKey.substring(0, 12) + '...' : 'NOT SET',
    publishable_key_prefix: pubKey ? pubKey.substring(0, 12) + '...' : 'NOT SET',
    webhook_secret_set: !!webhookSecret,
    note: 'Keys are partially shown for diagnosis only. Remove this endpoint after fixing.'
  });
});

app.use('/api/auth', require('./src/routes/auth.routes'));
app.use('/api/users', require('./src/routes/user.routes'));
app.use('/api/products', require('./src/routes/product.routes'));
app.use('/api/categories', require('./src/routes/category.routes'));
app.use('/api/orders', require('./src/routes/order.routes'));
app.use('/api/cart', require('./src/routes/cart.routes'));
app.use('/api/wishlist', require('./src/routes/wishlist.routes'));
app.use('/api/reviews', require('./src/routes/review.routes'));
app.use('/api/payments', require('./src/routes/payment.routes'));
app.use('/api/admin', require('./src/routes/admin.routes'));
app.use('/api/search', require('./src/routes/search.routes'));
app.use('/api/promo', require('./src/routes/promo.routes'));
app.use('/api/staff', require('./src/routes/staff.routes'));
app.use('/api/employees', require('./src/routes/employee.routes'));

app.use((req, res) => {
  res.status(404).json({ success: false, message: `Route ${req.originalUrl} not found` });
});

app.use((err, req, res, next) => {
  console.error(err.stack);
  const statusCode = err.statusCode || 500;
  res.status(statusCode).json({
    success: false,
    message: err.message || 'Internal server error'
  });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log('Laurea Fashion House API running on port ' + PORT);
});

module.exports = app;