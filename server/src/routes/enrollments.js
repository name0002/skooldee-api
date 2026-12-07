import { Router } from 'express';
import { all, get, run, newStudentLinkCode } from '../db.js';
import { wrap, bad } from '../util.js';
import { requireRole } from '../auth.js';
import { assertStudentCap } from './students.js';
import crypto from 'node:crypto';

const r = Router();

// GET /api/enrollments?status=pending   — list enrollment requests for this school
r.get('/', wrap((req, res) => {
  let rows = all(
    'SELECT * FROM enrollment_requests WHERE school_id = ? ORDER BY created_at DESC',
    req.schoolId);
  if (req.query.status) rows = rows.filter((x) => x.status === req.query.status);
  res.json(rows);
}));

// POST /api/enrollments/:id/accept  — convert to active student, mark accepted
r.post('/:id/accept', requireRole('owner', 'admin'), wrap((req, res) => {
  const enr = get('SELECT * FROM enrollment_requests WHERE id = ? AND school_id = ?',
    req.params.id, req.schoolId);
  if (!enr) throw bad('not found', 404);
  if (enr.status !== 'pending') throw bad('ใบสมัครนี้ถูกประมวลผลแล้ว');

  // the form already created a linked pipeline card → promote THAT card, don't duplicate
  const linked = enr.student_id
    ? get('SELECT * FROM students WHERE id = ? AND school_id = ?', enr.student_id, req.schoolId)
    : null;
  if (linked) {
    if (linked.status !== 'active') {
      assertStudentCap(req.schoolId, 1); // accepting = one more active seat (same gate as POST /students)
      run("UPDATE students SET status = 'active' WHERE id = ?", linked.id);
    }
    // backfill contact fields the request knows but the card is missing
    run(`UPDATE students SET parent_name = COALESCE(parent_name, ?), parent_phone = COALESCE(parent_phone, ?),
           line_id = COALESCE(line_id, ?), category = COALESCE(category, ?) WHERE id = ?`,
      enr.parent_name || null, enr.phone || null, enr.line_id || null, enr.category || null, linked.id);
    run("UPDATE enrollment_requests SET status = 'accepted' WHERE id = ?", enr.id);
    return res.json({ ok: true, student_id: linked.id });
  }

  // legacy request (submitted before the pipeline link existed) → create the student now
  assertStudentCap(req.schoolId, 1);
  const token = crypto.randomBytes(8).toString('hex');
  const result = run(
    `INSERT INTO students
       (school_id, name, parent_name, parent_phone, line_id, category, status, lead_source, parent_token,
        sessions_remaining, sessions_total, balance_due, points, referral_code)
     VALUES (?,?,?,?,?,?,'active','form',?,0,0,0,0,?)`,
    req.schoolId,
    enr.student_name,
    enr.parent_name || null,
    enr.phone || null,
    enr.line_id || null,
    enr.category || null,
    token,
    newStudentLinkCode(req.schoolId),
  );
  run("UPDATE enrollment_requests SET status = 'accepted', student_id = ? WHERE id = ?",
    Number(result.lastInsertRowid), enr.id);
  res.json({ ok: true, student_id: Number(result.lastInsertRowid) });
}));

// POST /api/enrollments/:id/reject
r.post('/:id/reject', requireRole('owner', 'admin'), wrap((req, res) => {
  const enr = get('SELECT id, student_id, status FROM enrollment_requests WHERE id = ? AND school_id = ?',
    req.params.id, req.schoolId);
  if (!enr) throw bad('not found', 404);
  // Accept guards on 'pending'; reject did not, so an already-accepted request could be
  // flipped to 'rejected' while the student it created stayed active — the two records then
  // disagreed about whether the applicant had been taken on.
  if (enr.status === 'accepted') throw bad('ใบสมัครนี้รับเข้าเรียนแล้ว หากต้องการยกเลิก ให้จัดการที่ข้อมูลนักเรียนแทน');
  if (enr.status === 'rejected') return res.json({ ok: true }); // already rejected — no-op
  run("UPDATE enrollment_requests SET status = 'rejected' WHERE id = ?", enr.id);
  // clean up the auto-created pipeline card — ONLY an untouched system-created lead
  // (never a manually-added student, never one with sessions/money attached)
  if (enr.student_id) {
    const s = get(
      `SELECT id FROM students WHERE id = ? AND school_id = ? AND lead_source IS NOT NULL
         AND status IN ('lead','trial_scheduled','trial_done')
         AND sessions_total = 0 AND balance_due = 0`,
      enr.student_id, req.schoolId);
    if (s && !get('SELECT id FROM invoices WHERE student_id = ? LIMIT 1', s.id)) {
      run('DELETE FROM students WHERE id = ?', s.id);
    }
  }
  res.json({ ok: true });
}));

// DELETE /api/enrollments/:id
r.delete('/:id', requireRole('owner', 'admin'), wrap((req, res) => {
  const enr = get('SELECT id FROM enrollment_requests WHERE id = ? AND school_id = ?',
    req.params.id, req.schoolId);
  if (!enr) throw bad('not found', 404);
  run('DELETE FROM enrollment_requests WHERE id = ?', enr.id);
  res.json({ ok: true });
}));

export default r;
