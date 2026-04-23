const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const { createClient } = require('@supabase/supabase-js');

const OTP_TTL_MS = Number(process.env.OTP_EXPIRES_MINUTES || 10) * 60 * 1000;
const OTP_COOLDOWN_MS = 60 * 1000;
const JWT_EXPIRES = process.env.JWT_EXPIRES_IN || '7d';

let authDb = null;
const otpCooldown = new Map();

let supabaseAdmin = null;

function useSupabaseAuth() {
    const url = process.env.SUPABASE_URL && String(process.env.SUPABASE_URL).trim();
    const service = process.env.SUPABASE_SERVICE_ROLE_KEY && String(process.env.SUPABASE_SERVICE_ROLE_KEY).trim();
    // Match server.js data layer: same two vars enable Supabase. No separate anon key required for server-side Auth.
    return Boolean(url && service);
}

function initSupabaseAuthClients() {
    const url = String(process.env.SUPABASE_URL).trim();
    const service = String(process.env.SUPABASE_SERVICE_ROLE_KEY).trim();
    const authOpts = { persistSession: false, autoRefreshToken: false };
    supabaseAdmin = createClient(url, service, { auth: authOpts });
}

function getJwtSecret() {
    const s = process.env.JWT_SECRET;
    if (s && s.length >= 16) {
        return s;
    }
    if (process.env.NODE_ENV === 'production') {
        throw new Error('Set JWT_SECRET in .env (at least 16 characters).');
    }
    if (!global.__readlogJwtDevSecret) {
        global.__readlogJwtDevSecret = crypto.randomBytes(32).toString('hex');
        console.warn('[auth] JWT_SECRET not set; using a temporary dev secret (tokens reset when the server restarts).');
    }
    return global.__readlogJwtDevSecret;
}

function openAuthDb() {
    const { DatabaseSync } = require('node:sqlite');
    const dbDir = path.join(__dirname, '..', 'data');
    if (!fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir, { recursive: true });
    }
    const db = new DatabaseSync(path.join(dbDir, 'auth.db'), { enableForeignKeyConstraints: true });
    db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL UNIQUE COLLATE NOCASE,
            password_hash TEXT NOT NULL,
            name TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS email_otps (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL COLLATE NOCASE,
            code TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_email_otps_email ON email_otps (email);
    `);
    return db;
}

function createMailTransport() {
    if (!process.env.SMTP_HOST || !process.env.SMTP_USER) {
        return null;
    }
    return nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS || '',
        },
    });
}

async function sendOtpEmail(email, code) {
    const transport = createMailTransport();
    const fromAddr = process.env.MAIL_FROM || `"ReadLog" <${process.env.SMTP_USER}>`;

    if (transport) {
        await transport.sendMail({
            from: fromAddr,
            to: email,
            subject: 'Your ReadLog verification code',
            text: `Your verification code is: ${code}\n\nThis code expires in ${OTP_TTL_MS / 60000} minutes.`,
            html: `<p>Your verification code is:</p><p style="font-size:26px;font-weight:700;letter-spacing:6px;font-family:monospace">${code}</p><p style="color:#64748b">This code expires in ${OTP_TTL_MS / 60000} minutes. If you did not request this, you can ignore this email.</p>`,
        });
        return;
    }

    if (process.env.DEV_LOG_OTP === '1') {
        console.log(`[DEV_LOG_OTP] ${email} → OTP: ${code}`);
        return;
    }

    throw new Error(
        'Email is not configured. Set SMTP_HOST, SMTP_USER, SMTP_PASS (and optional MAIL_FROM), or set DEV_LOG_OTP=1 for development.'
    );
}

function normalizeEmail(email) {
    return String(email || '')
        .trim()
        .toLowerCase();
}

function displayNameFromUser(user) {
    if (!user) return null;
    const m = user.user_metadata || {};
    const n = m.full_name || m.name;
    return n ? String(n).trim().slice(0, 120) || null : null;
}

function publicUserFromSupabaseUser(user) {
    if (!user) return null;
    return {
        id: user.id,
        email: user.email,
        name: displayNameFromUser(user),
    };
}

async function supabaseAuthEmailExists(email) {
    const { data, error } = await supabaseAdmin.rpc('readlog_auth_email_exists', {
        email_lookup: email,
    });
    if (error) {
        console.warn('[auth] readlog_auth_email_exists RPC failed (run supabase/schema.sql?):', error.message);
        return null;
    }
    return Boolean(data);
}

async function requireAuth(req, res, next) {
    const header = req.headers.authorization;
    const token = header && header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    if (useSupabaseAuth()) {
        try {
            const { data, error } = await supabaseAdmin.auth.getUser(token);
            if (error || !data.user) {
                return res.status(401).json({ error: 'Invalid or expired session' });
            }
            const u = data.user;
            req.user = {
                sub: u.id,
                email: u.email,
                name: displayNameFromUser(u),
            };
            return next();
        } catch {
            return res.status(401).json({ error: 'Invalid or expired session' });
        }
    }

    try {
        const secret = getJwtSecret();
        req.user = jwt.verify(token, secret);
        next();
    } catch {
        return res.status(401).json({ error: 'Invalid or expired session' });
    }
}

function issueToken(user) {
    const secret = getJwtSecret();
    return jwt.sign({ sub: user.id, email: user.email }, secret, { expiresIn: JWT_EXPIRES });
}

function attachLocalAuthRoutes(app) {
    authDb = openAuthDb();

    app.post('/api/auth/signup/send-otp', async (req, res) => {
        try {
            const email = normalizeEmail(req.body.email);
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({ error: 'A valid email address is required.' });
            }

            const existing = authDb.prepare('SELECT id FROM users WHERE email = ?').get(email);
            if (existing) {
                return res.status(409).json({ error: 'That email is already registered. Try logging in.' });
            }

            const last = otpCooldown.get(email);
            if (last && Date.now() - last < OTP_COOLDOWN_MS) {
                return res.status(429).json({ error: 'Please wait a minute before requesting another code.' });
            }

            const code = String(crypto.randomInt(100000, 1000000));
            const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

            authDb.prepare('DELETE FROM email_otps WHERE email = ?').run(email);
            authDb.prepare('INSERT INTO email_otps (email, code, expires_at) VALUES (?, ?, ?)').run(email, code, expiresAt);
            otpCooldown.set(email, Date.now());

            await sendOtpEmail(email, code);
            res.json({
                ok: true,
                message: 'We sent a verification code to your email.',
                expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
                resendAfterSeconds: Math.floor(OTP_COOLDOWN_MS / 1000),
            });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    app.post('/api/auth/signup/complete', (req, res) => {
        try {
            const email = normalizeEmail(req.body.email);
            const otp = String(req.body.otp || '').trim();
            const password = req.body.password;
            const name = String(req.body.name || '')
                .trim()
                .slice(0, 120);

            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({ error: 'A valid email address is required.' });
            }
            if (!/^\d{6}$/.test(otp)) {
                return res.status(400).json({ error: 'Enter the 6-digit code from your email.' });
            }
            if (!password || String(password).length < 8) {
                return res.status(400).json({ error: 'Password must be at least 8 characters.' });
            }

            const existing = authDb.prepare('SELECT id FROM users WHERE email = ?').get(email);
            if (existing) {
                return res.status(409).json({ error: 'That email is already registered.' });
            }

            const row = authDb.prepare('SELECT code, expires_at FROM email_otps WHERE email = ?').get(email);
            if (!row) {
                return res.status(400).json({ error: 'No verification code for this email. Request a new code.' });
            }
            if (row.code !== otp) {
                return res.status(400).json({ error: 'Invalid verification code.' });
            }
            if (new Date(row.expires_at).getTime() < Date.now()) {
                authDb.prepare('DELETE FROM email_otps WHERE email = ?').run(email);
                return res.status(400).json({ error: 'That code has expired. Request a new one.' });
            }

            const passwordHash = bcrypt.hashSync(String(password), 12);

            try {
                authDb.exec('BEGIN IMMEDIATE');
                authDb.prepare('INSERT INTO users (email, password_hash, name) VALUES (?, ?, ?)').run(
                    email,
                    passwordHash,
                    name || null
                );
                const created = authDb.prepare('SELECT id, email, name FROM users WHERE email = ?').get(email);
                authDb.prepare('DELETE FROM email_otps WHERE email = ?').run(email);
                authDb.exec('COMMIT');

                const token = issueToken(created);
                res.status(201).json({
                    token,
                    user: { id: created.id, email: created.email, name: created.name },
                });
            } catch (txErr) {
                try {
                    authDb.exec('ROLLBACK');
                } catch (_) {
                    /* ignore */
                }
                throw txErr;
            }
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    app.post('/api/auth/login', (req, res) => {
        try {
            const email = normalizeEmail(req.body.email);
            const password = req.body.password;

            if (!email || !password) {
                return res.status(400).json({ error: 'Email and password are required.' });
            }

            const user = authDb.prepare('SELECT id, email, name, password_hash FROM users WHERE email = ?').get(email);
            if (!user || !bcrypt.compareSync(String(password), user.password_hash)) {
                return res.status(401).json({ error: 'Invalid email or password.' });
            }

            const token = issueToken({ id: user.id, email: user.email });
            res.json({
                token,
                user: { id: user.id, email: user.email, name: user.name },
            });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    app.get('/api/auth/me', requireAuth, (req, res) => {
        const row = authDb.prepare('SELECT id, email, name FROM users WHERE id = ?').get(req.user.sub);
        if (!row) {
            return res.status(401).json({ error: 'User not found.' });
        }
        res.json({ user: { id: row.id, email: row.email, name: row.name } });
    });
}

function attachSupabaseAuthRoutes(app) {
    app.post('/api/auth/signup/send-otp', async (req, res) => {
        try {
            const email = normalizeEmail(req.body.email);
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({ error: 'A valid email address is required.' });
            }

            const exists = await supabaseAuthEmailExists(email);
            if (exists === true) {
                return res.status(409).json({ error: 'That email is already registered. Try logging in.' });
            }

            const last = otpCooldown.get(email);
            if (last && Date.now() - last < OTP_COOLDOWN_MS) {
                return res.status(429).json({ error: 'Please wait a minute before requesting another code.' });
            }

            const code = String(crypto.randomInt(100000, 1000000));
            const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

            await supabaseAdmin.from('email_otps').delete().eq('email', email);
            const { error: insErr } = await supabaseAdmin.from('email_otps').insert({
                email,
                code,
                expires_at: expiresAt,
            });
            if (insErr) throw insErr;

            otpCooldown.set(email, Date.now());
            await sendOtpEmail(email, code);
            res.json({
                ok: true,
                message: 'We sent a verification code to your email.',
                expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
                resendAfterSeconds: Math.floor(OTP_COOLDOWN_MS / 1000),
            });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    app.post('/api/auth/signup/complete', async (req, res) => {
        try {
            const email = normalizeEmail(req.body.email);
            const otp = String(req.body.otp || '').trim();
            const password = req.body.password;
            const name = String(req.body.name || '')
                .trim()
                .slice(0, 120);

            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({ error: 'A valid email address is required.' });
            }
            if (!/^\d{6}$/.test(otp)) {
                return res.status(400).json({ error: 'Enter the 6-digit code from your email.' });
            }
            if (!password || String(password).length < 8) {
                return res.status(400).json({ error: 'Password must be at least 8 characters.' });
            }

            const exists = await supabaseAuthEmailExists(email);
            if (exists === true) {
                return res.status(409).json({ error: 'That email is already registered.' });
            }

            const { data: row, error: selErr } = await supabaseAdmin
                .from('email_otps')
                .select('code, expires_at')
                .eq('email', email)
                .maybeSingle();

            if (selErr) throw selErr;
            if (!row) {
                return res.status(400).json({ error: 'No verification code for this email. Request a new code.' });
            }
            if (row.code !== otp) {
                return res.status(400).json({ error: 'Invalid verification code.' });
            }
            if (new Date(row.expires_at).getTime() < Date.now()) {
                await supabaseAdmin.from('email_otps').delete().eq('email', email);
                return res.status(400).json({ error: 'That code has expired. Request a new one.' });
            }

            const meta = {};
            if (name) meta.full_name = name;

            const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
                email,
                password: String(password),
                email_confirm: true,
                user_metadata: meta,
            });

            if (createErr) {
                const msg = createErr.message || '';
                if (/already registered|already been registered|duplicate/i.test(msg)) {
                    return res.status(409).json({ error: 'That email is already registered.' });
                }
                throw createErr;
            }

            await supabaseAdmin.from('email_otps').delete().eq('email', email);

            const { data: sessionData, error: signErr } = await supabaseAdmin.auth.signInWithPassword({
                email,
                password: String(password),
            });

            if (signErr || !sessionData.session) {
                return res.status(500).json({
                    error: 'Account created but automatic sign-in failed. Please try logging in.',
                    details: signErr?.message,
                });
            }

            res.status(201).json({
                token: sessionData.session.access_token,
                user: publicUserFromSupabaseUser(sessionData.user),
            });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    app.post('/api/auth/login', async (req, res) => {
        try {
            const email = normalizeEmail(req.body.email);
            const password = req.body.password;

            if (!email || !password) {
                return res.status(400).json({ error: 'Email and password are required.' });
            }

            const { data, error } = await supabaseAdmin.auth.signInWithPassword({
                email,
                password: String(password),
            });

            if (error || !data.session) {
                return res.status(401).json({ error: 'Invalid email or password.' });
            }

            res.json({
                token: data.session.access_token,
                user: publicUserFromSupabaseUser(data.user),
            });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    app.get('/api/auth/me', requireAuth, (req, res) => {
        res.json({
            user: {
                id: req.user.sub,
                email: req.user.email,
                name: req.user.name,
            },
        });
    });
}

function attachAuthRoutes(app) {
    if (useSupabaseAuth()) {
        initSupabaseAuthClients();
        console.log('[auth] Using Supabase Auth (auth.users) and public.email_otps.');
        attachSupabaseAuthRoutes(app);
    } else {
        attachLocalAuthRoutes(app);
        const parts = [];
        if (!process.env.SUPABASE_URL || !String(process.env.SUPABASE_URL).trim()) {
            parts.push('SUPABASE_URL');
        }
        if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !String(process.env.SUPABASE_SERVICE_ROLE_KEY).trim()) {
            parts.push('SUPABASE_SERVICE_ROLE_KEY');
        }
        console.log(
            `[auth] Using local SQLite (data/auth.db). Set ${parts.join(' and ')} in .env to use Supabase Auth (auth.users).`
        );
    }
}

module.exports = { attachAuthRoutes, requireAuth };
