const jwt = require('jsonwebtoken');
const token = jwt.sign(
  { id: 1, email: 'admin@laureafashionhouse.com', role: 'admin' },
  'LaureAFashionHouse2026SecretKey!XyZ#9Bright',
  { expiresIn: '7d' }
);
console.log(token);
