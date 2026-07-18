import { Router } from 'express';
import { all, get, run } from '../db.js';
import { wrap, required, bad, today } from '../util.js';
import { maybeNotify, maybeNotifyTeacher } from '../line-push.js';
import { requirePage, ownStudentIds } from '../auth.js';

// resolve the teaching teacher_id from a class (recurring slot or makeup exception)
function classTeacherId(b) {
  if (b.slot_id) { const sl = get('SELECT teacher_id FROM schedule_slots WHERE id = ?', b.slot_id); if (sl) return sl.teacher_id; }
  if (b.exception_id) { const ex = get('SELECT teacher_id FROM schedule_exceptions WHERE id = ?', b.exception_id); if (ex) return ex.teacher_id; }
  return null;
}

const r = Router();
const POINTS_PER_ATTEND = 10; // matches prototype: present = +10 points

// GET /api/attendance?date=YYYY-MM-DD  OR  ?student_id=N (history for one student)
r.get('/', wrap((req, res) => {
  const sid = req.schoolId;
  // teachers scoped to 'own' only see their own students' attendance
  const ownSet = req.scopeOwn ? new Set(ownStudentIds(sid, req.teacherId)) : null;
  // Per-student attendance history. 366 rows ≈ several years of weekly lessons —
  // enough for the calendar/summary in the student drawer to cover the full course
  // history, not just the most recent month.
  if (req.query.student_id) {
    if (ownSet && !ownSet.has(Number(req.query.student_id))) throw bad('student not found', 404);
    const rows = all(
      `SELECT a.*, s.name AS student_name FROM attendance a
         JOIN students s ON s.id = a.student_id
        WHERE a.school_id = ? AND a.student_id = ?
        ORDER BY a.date DESC, a.created_at DESC LIMIT 366`, sid, req.query.student_id);
    return res.json({ student_id: req.query.student_id, records: rows });
  }
  // By date (default today)
  const date = req.query.date || today();
  let rows = all(
    `SELECT a.*, s.name AS student_name FROM attendance a
       JOIN students s ON s.id = a.student_id
      WHERE a.school_id = ? AND a.date = ? ORDER BY a.created_at DESC`, sid, date);
  if (ownSet) rows = rows.filter((a) => ownSet.has(a.student_id));
  const summary = { present: 0, absent: 0, leave: 0 };
  rows.forEach((a) => { summary[a.status] = (summary[a.status] || 0) + 1; });
  res.json({ date, summary, records: rows });
}));

// resolve the subject category of a class from its slot / makeup exception
function classCategory(b) {
  if (b.category) return b.category;
  if (b.slot_id) { const sl = get('SELECT category FROM schedule_slots WHERE id = ?', b.slot_id); if (sl) return sl.category; }
  if (b.exception_id) { const ex = get('SELECT category FROM schedule_exceptions WHERE id = ?', b.exception_id); if (ex) return ex.category; }
  return null;
}

// Which packages_json entry should this class consume? Priority:
//   1. exact subject match (keys compared trimmed + case-insensitive)
//   2. a "general" package with no category (catch-all course)
//   3. the only package a single-course student has
// Returns -1 for a multi-subject student whose class matches NONE of their
// courses. The caller must then deduct nothing — the old behavior fell back to
// the FIRST package, so e.g. a guitar class silently drained the piano balance.
function packageIndexFor(arr, category) {
  const norm = (v) => String(v == null ? '' : v).trim().toLowerCase();
  const key = norm(category);
  if (key) {
    const exact = arr.findIndex((p) => norm(p.category) === key);
    if (exact >= 0) return exact;
  }
  const general = arr.findIndex((p) => !norm(p.category));
  if (general >= 0) return general;
  return arr.length === 1 ? 0 : -1;
}

// Does this attendance status consume a session? 'present' always does. 'absent' (an
// unexcused no-show) only does when the school opts into that policy — 'leave' (informed
// in advance) NEVER does, regardless of the policy. A missing/cleared record (null/'clear')
// never consumes.
function consumesSession(status, noShowDeducts) {
  return status === 'present' || (status === 'absent' && !!noShowDeducts);
}

// adjust a specific subject's remaining inside packages_json (+/- 1, clamped).
// Returns:
//   null                       → no structured packages (caller adjusts the aggregate only)
//   { skip: true }             → unattributable class: caller must not deduct ANY session
//   { json, remaining, label } → adjusted; new per-subject balance for the near-limit notice
function adjustPackage(student, category, delta) {
  if (!student.packages_json) return null;
  try {
    const arr = JSON.parse(student.packages_json);
    if (!Array.isArray(arr) || !arr.length) return null;
    const idx = packageIndexFor(arr, category);
    if (idx < 0) return { skip: true };
    const p = arr[idx];
    p.sessions_remaining = Math.max(0, Math.min(p.sessions_total || 0, (p.sessions_remaining || 0) + delta));
    return { json: JSON.stringify(arr), remaining: p.sessions_remaining, label: p.name || p.category || null };
  } catch { return null; }
}

// POST /api/attendance — mark a student. status: present|absent|leave|clear
// Server is the SINGLE SOURCE OF TRUTH and fully idempotent: it looks up the existing
// mark for this exact class-instance (student + date + same slot or same makeup
// exception) and derives the previous state from the DB — NOT from the client. This
// means repeat clicks, "mark all", page reloads, or two devices can never double-count
// a session or pile up duplicate rows. The client's prev_present field is ignored.
r.post('/', requirePage('attendance', 'manage'), wrap((req, res) => {
  const b = required(req.body, ['student_id', 'status']);
  if (!['present', 'absent', 'leave', 'clear'].includes(b.status)) throw bad('invalid status');
  if (req.scopeOwn && !ownStudentIds(req.schoolId, req.teacherId).includes(Number(b.student_id))) throw bad('student not found', 404);
  const student = get('SELECT * FROM students WHERE id = ? AND school_id = ?', b.student_id, req.schoolId);
  if (!student) throw bad('student not found', 404);
  const date = b.date || today();

  // the one existing mark for this class-instance (if any)
  const existing = get(
    `SELECT * FROM attendance
       WHERE school_id = ? AND student_id = ? AND date = ?
         AND IFNULL(slot_id, 0) = IFNULL(?, 0)
         AND IFNULL(exception_id, 0) = IFNULL(?, 0)
       ORDER BY id LIMIT 1`,
    req.schoolId, student.id, date, b.slot_id || null, b.exception_id || null);

  const prevStatus = existing ? existing.status : null;
  const wasPresent = prevStatus === 'present';
  const nowPresent = b.status === 'present';
  const becameP = nowPresent && !wasPresent;   // present-only — drives POINTS (unchanged: no-show never earns/loses points)
  const leftP   = !nowPresent && wasPresent;
  const statusChanged = b.status !== prevStatus;

  const sch = get('SELECT near_limit_threshold, no_show_deducts_session FROM schools WHERE id = ?', req.schoolId);
  const noShowDeducts = !!(sch && sch.no_show_deducts_session);
  const wasConsuming = consumesSession(prevStatus, noShowDeducts);
  const nowConsuming = consumesSession(b.status, noShowDeducts);
  const sessionBecame = nowConsuming && !wasConsuming; // drives the SESSION deduction — present
  const sessionLeft   = !nowConsuming && wasConsuming; // always qualifies; absent only when the policy is on

  let remainingAfter = student.sessions_remaining;
  // captured here (outer scope) so the near-limit notification block further down can read
  // them — declaring these inside the if-block below threw "subjectRemaining is not defined"
  // on every present mark (the notification runs in a separate `if (sessionBecame)` block).
  let subjectRemaining = null;
  let subjectLabel = null;
  let deductionSkipped = false;
  let pkgJsonToSave = null;
  let newPoints = student.points || 0;
  let appliedPointsDelta = 0;

  if (sessionBecame || sessionLeft) {
    const d = sessionBecame ? -1 : 1;
    const adj = adjustPackage(student, classCategory(b), d);
    if (adj && adj.skip) {
      // multi-subject student, class matches none of their courses → consume nothing
      // (neither a package nor the aggregate; deducting a sibling course corrupts a
      // paid balance). Attendance still recorded below. Symmetric on un-mark: the same
      // resolution finds no target, so there's nothing to refund either.
      deductionSkipped = true;
    } else {
      remainingAfter = Math.max(0, student.sessions_remaining + d);
      if (adj) {
        pkgJsonToSave = adj.json;
        // per-subject remaining so the near-limit notification is per-course, not aggregate
        if (sessionBecame) { subjectRemaining = adj.remaining; subjectLabel = adj.label; }
      }
    }
  }
  if (becameP || leftP) {
    // compute the new balance here (0-floored) so we can log the ACTUAL points change to the
    // ledger — both on earn (present) and refund (un-mark). Otherwise the refund adjusted the
    // balance without a ledger row and SUM(ledger) drifted away from students.points.
    const nominal = becameP ? POINTS_PER_ATTEND : -POINTS_PER_ATTEND;
    newPoints = Math.max(0, (student.points || 0) + nominal);
    appliedPointsDelta = newPoints - (student.points || 0);
  }
  // one write for both concerns — they don't always fire together (e.g. present→absent
  // under the no-show policy revokes points but leaves the session deducted, since the
  // class was still "used"; a bare no-show deducts a session but never touches points)
  if (sessionBecame || sessionLeft || becameP || leftP) {
    if (pkgJsonToSave != null) run('UPDATE students SET sessions_remaining = ?, points = ?, packages_json = ? WHERE id = ? AND school_id = ?',
      remainingAfter, newPoints, pkgJsonToSave, student.id, req.schoolId);
    else run('UPDATE students SET sessions_remaining = ?, points = ? WHERE id = ? AND school_id = ?',
      remainingAfter, newPoints, student.id, req.schoolId);
    if (appliedPointsDelta !== 0) run('INSERT INTO points_ledger (school_id, student_id, delta, reason) VALUES (?,?,?,?)',
      req.schoolId, student.id, appliedPointsDelta, becameP ? 'เช็คชื่อเข้าเรียน' : 'ยกเลิกเช็คชื่อ');
  }

  // upsert the single row: update in place, insert if new, delete on clear
  let recId = existing ? existing.id : null;
  if (b.status === 'clear') {
    if (existing) run('DELETE FROM attendance WHERE id = ? AND school_id = ?', existing.id, req.schoolId);
    recId = null;
  } else if (existing) {
    run('UPDATE attendance SET status = ?, points_awarded = ?, slot_id = ?, exception_id = ? WHERE id = ? AND school_id = ?',
      b.status, nowPresent ? POINTS_PER_ATTEND : 0, b.slot_id || null, b.exception_id || null, existing.id, req.schoolId);
  } else {
    const result = run(
      'INSERT INTO attendance (school_id, student_id, slot_id, date, status, points_awarded, exception_id) VALUES (?,?,?,?,?,?,?)',
      req.schoolId, student.id, b.slot_id || null, date, b.status, nowPresent ? POINTS_PER_ATTEND : 0, b.exception_id || null);
    recId = Number(result.lastInsertRowid);
  }

  // notify only when the status actually CHANGED to absent/leave (no duplicate LINE spam)
  if ((b.status === 'absent' || b.status === 'leave') && statusChanged) {
    const word = b.status === 'absent' ? 'ขาดเรียน' : 'ลาเรียน';
    // transparency: tell the parent WHY their balance just dropped, so a no-show deduction
    // never arrives as a surprise on the next invoice/portal visit
    const deductNote = (b.status === 'absent' && sessionBecame && !deductionSkipped)
      ? '\n(หักคาบเรียน 1 ครั้ง ตามนโยบายของโรงเรียนค่ะ)' : '';
    maybeNotify(req.schoolId, student.id, 'absent',
      `🔔 แจ้งการเข้าเรียน\nวันที่ ${date} น้อง${student.nickname || student.name} ${word}ค่ะ${deductNote}`);
    // also let the teaching teacher know a student in their class is out
    const tId = classTeacherId(b);
    if (tId) maybeNotifyTeacher(req.schoolId, tId, 't_absent',
      `🔔 นักเรียนในคาบ${word}\nวันที่ ${date} น้อง${student.nickname || student.name} ${word}ค่ะ`);
  }
  if (sessionBecame && !deductionSkipped) {
    const thr = (sch && sch.near_limit_threshold) || 2;
    // for multi-subject students: check per-subject remaining (not aggregate)
    const checkRemaining = subjectRemaining !== null ? subjectRemaining : remainingAfter;
    if (checkRemaining > 0 && checkRemaining <= thr) {
      const prefix = subjectLabel ? `วิชา${subjectLabel}` : `คอร์ส`;
      maybeNotify(req.schoolId, student.id, 'near_limit',
        `⏰ ${prefix}ของน้อง${student.nickname || student.name} เหลืออีก ${checkRemaining} ครั้ง\nควรต่อคอร์สเพื่อเรียนต่อเนื่องค่ะ 🎵`);
    }
  }

  const updated = get('SELECT id, name, sessions_remaining, points, packages_json FROM students WHERE id = ? AND school_id = ?', student.id, req.schoolId);
  res.status(201).json({
    attendance: recId ? get('SELECT * FROM attendance WHERE id = ?', recId) : null,
    student: updated,
    // true when the mark was recorded but NO session was deducted, because the class
    // couldn't be attributed to any of a multi-subject student's courses
    ...(deductionSkipped ? { deduction_skipped: true } : {}),
  });
}));

export default r;
