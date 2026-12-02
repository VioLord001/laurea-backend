const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { query } = require('../config/database');
const { sendEmail } = require('../services/email.service');

const signToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRE || '7d'
  });
};

const sendTokenResponse = (user, statusCode, res) => {
  const token = signToken(user.id);
  const cookieOptions = {
    expires: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict'
  };
  res.status(statusCode).cookie('token', token, cookieOptions).json({
    success: true,
    token,
    user: {
      id: user.id,
      first_name: user.first_name,
      last_name: user.last_name,
      firstName: user.first_name,
      lastName: user.last_name,
      email: user.email,
      role: user.role || 'customer',
      avatar: user.avatar,
      employee_profile_completed: user.employee_profile_completed || false,
      is_approved: user.is_approved !== false,
      nationality: user.nationality || '',
      country_of_residence: user.country_of_residence || '',
      phone: user.phone || '',
    }
  });
};

const generateCode = () => Math.floor(100000 + Math.random() * 900000).toString();

const getLocation = async (ip) => {
  try {
    const cleanIp = ip?.replace('::ffff:', '') || '';
    if (!cleanIp || cleanIp === '::1' || cleanIp === '127.0.0.1') {
      return { country: 'Local', city: 'Local' };
    }
    const geoRes = await fetch(`http://ip-api.com/json/${cleanIp}?fields=country,city,status`);
    const geo = await geoRes.json();
    if (geo.status === 'success') {
      return { country: geo.country || 'Unknown', city: geo.city || 'Unknown' };
    }
    return { country: 'Unknown', city: 'Unknown' };
  } catch {
    return { country: 'Unknown', city: 'Unknown' };
  }
};

// POST /api/auth/register
const register = async (req, res, next) => {
  try {
    const { firstName, lastName, email, password } = req.body;

    const existing = await query('SELECT id FROM users WHERE email = $1', [email.toLowerCase()]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ success: false, message: 'Email already registered.' });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const result = await query(
      `INSERT INTO users (first_name, last_name, email, password, is_email_verified)
       VALUES ($1, $2, $3, $4, false) RETURNING *`,
      [firstName, lastName, email.toLowerCase(), hashedPassword]
    );

    const user = result.rows[0];

    // Generate verification code
    const code = generateCode();
    const expires = new Date(Date.now() + 30 * 60 * 1000);

    await query(
      `INSERT INTO verification_codes (user_id, email, code, type, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [user.id, user.email, code, 'register', expires]
    );

    // Send verification code email
    let regEmailSent = false;
    try {
      await sendEmail({
        to: user.email,
        template: 'verificationCode',
        data: { firstName: user.first_name, code, type: 'register' }
      });
      regEmailSent = true;
    } catch(emailErr) {
      console.log('Verification email failed:', emailErr.message);
    }

    // If email fails — auto verify and log in
    if (!regEmailSent) {
      await query(`UPDATE users SET is_email_verified = true WHERE id = $1`, [user.id]);
      try {
        const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.ip || 'unknown';
        const device = req.headers['user-agent'] || 'unknown';
        const { country, city } = await getLocation(ip);
        await query(`UPDATE users SET last_login = NOW(), login_count = login_count + 1 WHERE id = $1`, [user.id]);
        await query(`INSERT INTO user_sessions (user_id, ip_address, device, country, city) VALUES ($1, $2, $3, $4, $5)`, [user.id, ip, device, country, city]);
      } catch(e) {}
      return sendTokenResponse(user, 201, res);
    }

    res.status(201).json({
      success: true,
      requiresVerification: true,
      email: user.email,
      message: 'A 6-digit verification code has been sent to your email.'
    });

  } catch (err) {
    next(err);
  }
};

// POST /api/auth/verify-registration
const verifyRegistration = async (req, res, next) => {
  try {
    const { email, code } = req.body;

    const result = await query(
      `SELECT vc.*, u.id as user_id FROM verification_codes vc
       JOIN users u ON u.email = vc.email
       WHERE vc.email = $1 AND vc.code = $2 AND vc.type = 'register'
       AND vc.used = false AND vc.expires_at > NOW() AT TIME ZONE 'UTC'
       ORDER BY vc.created_at DESC LIMIT 1`,
      [email.toLowerCase(), code]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ success: false, message: 'Invalid or expired verification code.' });
    }

    const record = result.rows[0];
    await query('UPDATE verification_codes SET used = true WHERE id = $1', [record.id]);
    await query(`UPDATE users SET is_email_verified = true, updated_at = NOW() WHERE id = $1`, [record.user_id]);

    const userResult = await query('SELECT * FROM users WHERE id = $1', [record.user_id]);
    const user = userResult.rows[0];

    try {
      const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.ip || 'unknown';
      const device = req.headers['user-agent'] || 'unknown';
      const { country, city } = await getLocation(ip);
      await query(`UPDATE users SET last_login = NOW(), login_count = login_count + 1 WHERE id = $1`, [user.id]);
      await query(`INSERT INTO user_sessions (user_id, ip_address, device, country, city) VALUES ($1, $2, $3, $4, $5)`, [user.id, ip, device, country, city]);
    } catch(e) { console.log('Track error:', e.message); }

    try {
      await sendEmail({
        to: user.email,
        template: 'welcome',
        data: { firstName: user.first_name }
      });
    } catch(e) { console.log('Welcome email failed:', e.message); }

    sendTokenResponse(user, 200, res);
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/login
const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    const result = await query(
      'SELECT * FROM users WHERE email = $1 AND is_active = true',
      [email.toLowerCase()]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    const user = result.rows[0];

    if (!user.password) {
      return res.status(401).json({ success: false, message: 'Please login with your social account.' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    // Send 2FA code
    const code = generateCode();
    const expires = new Date(Date.now() + 30 * 60 * 1000);

    await query(
      `INSERT INTO verification_codes (user_id, email, code, type, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [user.id, user.email, code, 'login', expires]
    );

    let emailSent = false;
    try {
      await sendEmail({
        to: user.email,
        template: 'verificationCode',
        data: { firstName: user.first_name, code, type: 'login' }
      });
      emailSent = true;
    } catch(e) { console.log('2FA email failed:', e.message); }

    // If email fails — log in directly
    if (!emailSent) {
      try {
        const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.ip || 'unknown';
        const device = req.headers['user-agent'] || 'unknown';
        const { country, city } = await getLocation(ip);
        await query(`UPDATE users SET last_login = NOW(), login_count = login_count + 1 WHERE id = $1`, [user.id]);
        await query(`INSERT INTO user_sessions (user_id, ip_address, device, country, city) VALUES ($1, $2, $3, $4, $5)`, [user.id, ip, device, country, city]);
      } catch(e) {}
      return sendTokenResponse(user, 200, res);
    }

    res.json({
      success: true,
      requires2FA: true,
      email: user.email,
      message: 'A verification code has been sent to your email.'
    });

  } catch (err) {
    next(err);
  }
};

// POST /api/auth/verify-login
const verifyLogin = async (req, res, next) => {
  try {
    const { email, code } = req.body;

    const result = await query(
      `SELECT vc.*, u.id as user_id FROM verification_codes vc
       JOIN users u ON u.email = vc.email
       WHERE vc.email = $1 AND vc.code = $2 AND vc.type = 'login'
       AND vc.used = false AND vc.expires_at > NOW() AT TIME ZONE 'UTC'
       ORDER BY vc.created_at DESC LIMIT 1`,
      [email.toLowerCase(), code]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ success: false, message: 'Invalid or expired verification code.' });
    }

    const record = result.rows[0];
    await query('UPDATE verification_codes SET used = true WHERE id = $1', [record.id]);

    const userResult = await query('SELECT * FROM users WHERE id = $1', [record.user_id]);
    const user = userResult.rows[0];

    try {
      const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.ip || 'unknown';
      const device = req.headers['user-agent'] || 'unknown';
      const { country, city } = await getLocation(ip);
      await query(`UPDATE users SET last_login = NOW(), login_count = login_count + 1 WHERE id = $1`, [user.id]);
      await query(`INSERT INTO user_sessions (user_id, ip_address, device, country, city) VALUES ($1, $2, $3, $4, $5)`, [user.id, ip, device, country, city]);
    } catch(e) { console.log('Track error:', e.message); }

    sendTokenResponse(user, 200, res);
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/resend-code
const resendCode = async (req, res, next) => {
  try {
    const { email, type } = req.body;
    const userResult = await query('SELECT * FROM users WHERE email = $1', [email.toLowerCase()]);
    if (userResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    const user = userResult.rows[0];
    const code = generateCode();
    const expires = new Date(Date.now() + 30 * 60 * 1000);
    await query(
      `INSERT INTO verification_codes (user_id, email, code, type, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [user.id, user.email, code, type, expires]
    );
    await sendEmail({
      to: user.email,
      template: 'verificationCode',
      data: { firstName: user.first_name, code, type }
    });
    res.json({ success: true, message: 'New verification code sent.' });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/logout
const logout = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(' ')[1] || req.cookies?.token;
    if (token) {
      const decoded = jwt.decode(token);
      if (decoded?.exp) {
        try {
          await query(
            'INSERT INTO token_blacklist (token, expires_at) VALUES ($1, to_timestamp($2))',
            [token, decoded.exp]
          );
        } catch(e) { console.log('Token blacklist failed:', e.message); }
      }
    }
    res.cookie('token', '', { expires: new Date(0), httpOnly: true });
    res.json({ success: true, message: 'Logged out successfully.' });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/forgot-password
const forgotPassword = async (req, res, next) => {
  try {
    const { email } = req.body;
    const result = await query('SELECT * FROM users WHERE email = $1', [email.toLowerCase()]);
    const message = 'If that email exists, a reset link has been sent.';
    if (result.rows.length === 0) {
      return res.json({ success: true, message });
    }
    const user = result.rows[0];
    const resetToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = crypto.createHash('sha256').update(resetToken).digest('hex');
    const expires = new Date(Date.now() + 30 * 60 * 1000);
    await query(
      'UPDATE users SET password_reset_token = $1, password_reset_expires = $2 WHERE id = $3',
      [hashedToken, expires, user.id]
    );
    try {
      await sendEmail({
        to: user.email,
        subject: 'Reset your Laurea password',
        template: 'passwordReset',
        data: { firstName: user.first_name, resetToken, resetUrl: `${process.env.CLIENT_URL}/auth/reset-password?token=${resetToken}` }
      });
    } catch(emailErr) {
      console.log('Reset email failed:', emailErr.message);
    }
    res.json({ success: true, message });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/auth/reset-password/:token
const resetPassword = async (req, res, next) => {
  try {
    const { token } = req.params;
    const { password } = req.body;
    const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
    const result = await query(
      'SELECT * FROM users WHERE password_reset_token = $1 AND password_reset_expires > NOW()',
      [hashedToken]
    );
    if (result.rows.length === 0) {
      return res.status(400).json({ success: false, message: 'Reset token is invalid or has expired.' });
    }
    const hashedPassword = await bcrypt.hash(password, 12);
    await query(
      'UPDATE users SET password = $1, password_reset_token = NULL, password_reset_expires = NULL WHERE id = $2',
      [hashedPassword, result.rows[0].id]
    );
    res.json({ success: true, message: 'Password reset successfully. Please log in.' });
  } catch (err) {
    next(err);
  }
};

// GET /api/auth/me
const getMe = async (req, res) => {
  res.json({ success: true, user: req.user });
};

module.exports = { register, login, logout, forgotPassword, resetPassword, getMe, verifyRegistration, verifyLogin, resendCode };