import { Router } from 'express';
import { get, run, schoolIdBySlug } from '../db.js';
import { hashPassword, verifyPassword, signToken, requireAuth, resolvePerms, isPlatformAdmin } from '../auth.js';
import { wrap, required, bad, isReservedSlug } from '../util.js';
import crypto from 'node:crypto';
import { sendEmail, tplWelcome, tplPasswordReset, emailEnabled } from '../email.js';
import { notifyPlatformOwner } from '../line-push.js';
import { authLimit } from '../rateLimit.js';
import { schoolTypeKey, presetCategoriesJson } from '../subjectPresets.js';

const r = Router();

// POST /api/auth/register — create a new school + its owner account (sign-up flow)
r.post('/register', authLimit, wrap((req, res) => {
  const { school, name, email, password, category } = required(req.body, ['school', 'name', 'email', 'password']);
  if (String(password).length < 6) throw bad('password must be at least 6 characters');
  if (get('SELECT id FROM users WHERE email = ?', email)) throw bad('email already registered', 409);

  let baseSlug = String(school).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '');
  if (baseSlug.length < 3 || isReservedSlug(baseSlug)) baseSlug = `school-${Date.now()}`;
  // slug is UNIQUE — append -2, -3, … so two schools with the same name don't hit the
  // constraint and 500 (which also leaked the raw SQL error to the client).
  let slug = baseSlug;
  // also skip retired names (school_slug_aliases): those still point at their old school
  for (let n = 2; schoolIdBySlug(slug); n++) slug = `${baseSlug}-${n}`;
  // Store the type as the key Settings uses, and give the school starting subjects that
  // fit it (a tutoring school shouldn't open the app to piano/guitar/singing).
  const typeKey = schoolTypeKey(category);
  const sch = run('INSERT INTO schools (name, slug, category, categories_json) VALUES (?, ?, ?, ?)',
    school, slug, typeKey, presetCategoriesJson(typeKey));
  const schoolId = Number(sch.lastInsertRowid);
  // start 14-day free trial
  const trialEnd = new Date(Date.now() + 14 * 86400_000).toISOString();
  run('UPDATE schools SET plan_expires = ? WHERE id = ?', trialEnd, schoolId);
  const u = run(
    'INSERT INTO users (school_id, email, password_hash, name, role) VALUES (?, ?, ?, ?, ?)',
    schoolId, email, hashPassword(password), name, 'owner'
  );
  const user = { id: Number(u.lastInsertRowid), school_id: schoolId, name, role: 'owner' };
  if (emailEnabled) {
    sendEmail({ to: email, ...tplWelcome({ schoolName: school, ownerName: name }) })
      .catch(e => console.error('[email] welcome failed:', e));
  }
  notifyPlatformOwner(`🔔 ${school} ลงทะเบียนใหม่ — 14 วันทดลองเริ่มแล้ว\nผู้ติดต่อ: ${name} (${email})`);
  res.status(201).json({ token: signToken(user), user: { ...user, email } });
}));

// POST /api/auth/login
r.post('/login', authLimit, wrap((req, res) => {
  const { email, password } = required(req.body, ['email', 'password']);
  const user = get('SELECT * FROM users WHERE email = ?', email);
  if (!user || !verifyPassword(password, user.password_hash)) throw bad('invalid credentials', 401);
  res.json({
    token: signToken(user),
    user: { id: user.id, school_id: user.school_id, name: user.name, email: user.email, role: user.role },
  });
}));

// PATCH /api/auth/password — change password (authenticated; requires current password)
r.patch('/password', requireAuth, wrap((req, res) => {
  const { current_password, new_password } = required(req.body, ['current_password', 'new_password']);
  if (String(new_password).length < 6) throw bad('new password must be at least 6 characters');
  const user = get('SELECT * FROM users WHERE id = ?', req.user.uid);
  if (!user || !verifyPassword(current_password, user.password_hash)) throw bad('รหัสผ่านปัจจุบันไม่ถูกต้อง', 401);
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(new_password), user.id);
  res.json({ ok: true });
}));

// POST /api/auth/forgot-password — request a reset token (no email yet; returns token for manual delivery)
r.post('/forgot-password', authLimit, wrap((req, res) => {
  const { email } = required(req.body, ['email']);
  const user = get('SELECT id FROM users WHERE email = ?', email);
  // Always respond 200 to avoid email enumeration
  if (!user) return res.json({ ok: true, note: 'if that email exists, a reset link will be sent' });
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + 3600_000).toISOString(); // 1 hour
  run('UPDATE users SET reset_token = ?, reset_expires = ? WHERE id = ?', token, expires, user.id);

  if (emailEnabled) {
    const APP_URL = process.env.APP_URL || 'https://skooldee.com';
    const resetUrl = `${APP_URL}/app.html?reset=${token}`;
    const tpl = tplPasswordReset({ email, resetUrl });
    sendEmail({ to: email, ...tpl }).catch(e => console.error('[email] failed to send reset:', e));
  }

  res.json({ ok: true, ...(emailEnabled ? {} : { _dev_token: token }) });
}));

// POST /api/auth/reset-password — consume reset token + set new password
r.post('/reset-password', authLimit, wrap((req, res) => {
  const { token, new_password } = required(req.body, ['token', 'new_password']);
  if (String(new_password).length < 6) throw bad('password must be at least 6 characters');
  const user = get('SELECT * FROM users WHERE reset_token = ?', token);
  if (!user || !user.reset_expires || new Date(user.reset_expires) < new Date()) throw bad('reset link is invalid or expired', 400);
  run('UPDATE users SET password_hash = ?, reset_token = NULL, reset_expires = NULL WHERE id = ?',
    hashPassword(new_password), user.id);
  const u = { id: user.id, school_id: user.school_id, name: user.name, role: user.role };
  res.json({ ok: true, token: signToken(u) });
}));

// PATCH /api/auth/profile — update own display name + phone
r.patch('/profile', requireAuth, wrap((req, res) => {
  const { name, phone } = req.body || {};
  if (!name || !String(name).trim()) throw bad('name is required');
  run('UPDATE users SET name = ?, phone = ? WHERE id = ?', String(name).trim(), phone ? String(phone).trim() : null, req.user.uid);
  res.json({ ok: true, name: String(name).trim(), phone: phone ? String(phone).trim() : null });
}));

// GET /api/auth/me
r.get('/me', requireAuth, wrap((req, res) => {
  const row = get('SELECT id, school_id, name, email, role, teacher_id, phone, permissions_json FROM users WHERE id = ?', req.user.uid);
  const user = {
    id: row.id, school_id: row.school_id, name: row.name, email: row.email, role: row.role,
    teacher_id: row.teacher_id || null, phone: row.phone || null,
    permissions: resolvePerms(row), // effective { scope, pages } — drives nav + write buttons
    is_platform_admin: isPlatformAdmin(row.email),
    email_configured: emailEnabled,
  };
  // Return the FULL safe school object (not just the basics) — the app hydrates
  // DATA._schoolRaw from this on every load, so settings like business hours,
  // name display, categories and assessment config must all be present here or
  // the Settings screen reverts to defaults after reload.
  const s = get(`SELECT id, name, slug, category, near_limit_threshold, categories_json, line_token, line_secret,
                        notify_prefs, name_display, hours_start, hours_end, contact_phone, line_oa_url,
                        line_oa_basic_id, liff_id, rooms_json, assessment_criteria_json,
                        show_assessments_to_parents, show_course_no_to_parents,
                        invite_message_template, payment_qr_image, logo_image,
                        plan, plan_expires, created_at
                   FROM schools WHERE id = ?`, req.schoolId);
  let school = null;
  if (s) {
    const { line_token, line_secret, notify_prefs, rooms_json, show_assessments_to_parents, show_course_no_to_parents, ...safe } = s;
    let prefs = {};
    try { prefs = notify_prefs ? JSON.parse(notify_prefs) : {}; } catch { prefs = {}; }
    let rooms = [];
    try { const a = JSON.parse(rooms_json || '[]'); rooms = Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.trim()) : []; } catch { rooms = []; }
    let days_remaining = null;
    if (s.plan_expires) {
      const diff = new Date(s.plan_expires).getTime() - Date.now();
      days_remaining = Math.ceil(diff / (1000 * 60 * 60 * 24));
    }
    school = {
      ...safe, rooms, notify_prefs: prefs,
      line_configured: !!line_token, line_secret_configured: !!line_secret,
      show_assessments_to_parents: !!show_assessments_to_parents,
      show_course_no_to_parents: !!show_course_no_to_parents,
      days_remaining,
    };
  }
  res.json({ user, school });
}));

export default r;
