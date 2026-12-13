import { Router } from 'express';
import { all, get, run } from '../db.js';
import { wrap, required, bad } from '../util.js';
import { requireFeature, requirePage, ownStudentIds } from '../auth.js';

const r = Router();
const requireReferrals = requireFeature('points', 'ระบบแนะนำเพื่อนใช้ได้ในแผน ACADEMY ขึ้นไป — อัปเกรดเพื่อเปิดใช้งาน');
// writes hand out points, so they need referrals:manage (teachers have none by default)
const canManage = requirePage('referrals', 'manage');
const ownsStudent = (req, id) => !req.scopeOwn || ownStudentIds(req.schoolId, req.teacherId).includes(Number(id));
const REFERRER_REWARD = 200; // matches prototype
// No friend reward is granted. A "friend" here is just a name and phone on the referral row —
// they aren't a student, and nothing links them to one if they later enrol, so there is no
// account to credit. The row used to record 100 anyway, which read like a payment that had
// been made; the UI has stopped promising it too. Wiring it up for real means capturing a
// code at sign-up and linking the new student back to the referral.
const FRIEND_REWARD = 0;

// GET /api/referrals
// Deliberately NOT selecting students.referral_code: that column is the LINE linking code
// (line.js resolves it to attach a LINE account to a student, overwriting whoever was linked
// before). Publishing it on a list any signed-in role could read handed out the means to take
// over a family's notification channel. Nothing in the UI rendered it — the referral share
// message builds its own display code in the browser.
//
// Left ungated by plan on purpose, matching how reads work elsewhere here (see the note on
// DELETE /schedule/sessions): a school that drops below ACADEMY can still see and wind down
// the referrals it already has, it just can't create or advance them.
r.get('/', wrap((req, res) => {
  let rows = all(
    `SELECT rf.*, s.name AS referrer_name FROM referrals rf
       JOIN students s ON s.id = rf.referrer_student_id
      WHERE rf.school_id = ? ORDER BY rf.created_at DESC`, req.schoolId);
  // a teacher scoped to 'own' sees only referrals by their own students — the rows carry the
  // phone numbers of people who aren't customers yet
  if (req.scopeOwn) {
    const own = new Set(ownStudentIds(req.schoolId, req.teacherId));
    rows = rows.filter((x) => own.has(x.referrer_student_id));
  }
  res.json(rows);
}));

// POST /api/referrals — record an invite from a student
r.post('/', canManage, requireReferrals, wrap((req, res) => {
  const b = required(req.body, ['referrer_student_id', 'friend_name']);
  if (!ownsStudent(req, b.referrer_student_id) || !get('SELECT id FROM students WHERE id = ? AND school_id = ?', b.referrer_student_id, req.schoolId))
    throw bad('referrer not found', 404);
  const result = run(
    'INSERT INTO referrals (school_id, referrer_student_id, friend_name, friend_phone, status) VALUES (?,?,?,?,?)',
    req.schoolId, b.referrer_student_id, b.friend_name, b.friend_phone || null, 'invited');
  res.status(201).json(get('SELECT * FROM referrals WHERE id = ?', Number(result.lastInsertRowid)));
}));

// PATCH /api/referrals/:id — advance status. On 'subscribed', award points to referrer.
r.patch('/:id', canManage, requireReferrals, wrap((req, res) => {
  const ref = get('SELECT * FROM referrals WHERE id = ? AND school_id = ?', req.params.id, req.schoolId);
  if (!ref || !ownsStudent(req, ref.referrer_student_id)) throw bad('referral not found', 404);
  const status = req.body.status;
  if (!['invited', 'trial', 'subscribed'].includes(status)) throw bad('invalid status');

  // Award once per referral, ever. Guarding on the CURRENT status let the reward be farmed:
  // subscribed → invited → subscribed paid out again each round trip. referrer_reward is a
  // record of having paid (0 until then), so it survives the status moving backwards.
  if (status === 'subscribed' && !(ref.referrer_reward > 0)) {
    run('UPDATE referrals SET status = ?, referrer_reward = ?, friend_reward = ? WHERE id = ?',
      status, REFERRER_REWARD, FRIEND_REWARD, ref.id);
    run('UPDATE students SET points = points + ? WHERE id = ? AND school_id = ?', REFERRER_REWARD, ref.referrer_student_id, req.schoolId);
    run('INSERT INTO points_ledger (school_id, student_id, delta, reason) VALUES (?,?,?,?)',
      req.schoolId, ref.referrer_student_id, REFERRER_REWARD, `แนะนำเพื่อน: ${ref.friend_name}`);
  } else {
    run('UPDATE referrals SET status = ? WHERE id = ?', status, ref.id);
  }
  res.json(get('SELECT * FROM referrals WHERE id = ?', ref.id));
}));

export default r;
