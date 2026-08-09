import { Router } from 'express';
import { all, get, run } from '../db.js';
import { wrap, required, bad } from '../util.js';
import { requireRole, ownStudentIds } from '../auth.js';

const r = Router();

const ownsStudent = (req, id) => !req.scopeOwn || ownStudentIds(req.schoolId, req.teacherId).includes(Number(id));

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// same ceiling PATCH /api/schools applies to the rubric itself, so a real submission can
// never exceed it — anything larger is a malformed client, not a teacher's grading
const MAX_CRITERIA = 12;

// The criteria this subject is actually graded on, from the school's rubric
// ({ "<catKey>": [names] }). Returns null when the school hasn't defined one for this
// subject, in which case we accept the submitted names (still capped and length-limited)
// rather than blocking a school that never configured a rubric.
function rubricFor(schoolId, category) {
  const s = get('SELECT assessment_criteria_json FROM schools WHERE id = ?', schoolId);
  let rubric = null;
  try { rubric = s && s.assessment_criteria_json ? JSON.parse(s.assessment_criteria_json) : null; } catch { rubric = null; }
  if (!rubric || typeof rubric !== 'object' || Array.isArray(rubric)) return null;
  const list = category ? rubric[category] : null;
  return Array.isArray(list) && list.length ? list : null;
}

// Clamp each criterion score to 1..5 (0 = not rated → dropped). When the school has a
// rubric for this subject, scores are kept only for criteria that are in it — the same rule
// staff evaluations already apply against their template. Without it any name at all could
// be stored, and nothing bounded how many.
function cleanScores(raw, allowed) {
  const out = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      const name = String(k).trim().slice(0, 60);
      const n = Math.round(Number(v));
      if (!name || !(n >= 1 && n <= 5)) continue;
      if (allowed && !allowed.includes(name)) continue;
      out[name] = n;
    }
  }
  return out;
}

// GET /api/assessments?student_id=X — assessment history for one student (school-scoped)
r.get('/', wrap((req, res) => {
  const sid = req.query.student_id;
  if (!sid) throw bad('student_id required');
  if (!ownsStudent(req, sid)) throw bad('student not found', 404);
  const stu = get('SELECT id FROM students WHERE id = ? AND school_id = ?', sid, req.schoolId);
  if (!stu) throw bad('student not found', 404);
  const rows = all(
    `SELECT a.*, t.name AS teacher_name FROM assessments a
       LEFT JOIN teachers t ON t.id = a.teacher_id
      WHERE a.student_id = ? AND a.school_id = ?
      ORDER BY a.date DESC, a.id DESC LIMIT 50`, sid, req.schoolId);
  res.json(rows.map((a) => ({
    id: a.id, category: a.category, date: a.date,
    scores: (() => { try { return JSON.parse(a.scores_json || '{}'); } catch { return {}; } })(),
    note: a.note || null, teacher: a.teacher_name || null, created_at: a.created_at,
  })));
}));

// POST /api/assessments — record a new assessment (owner/admin/teacher)
r.post('/', requireRole('owner', 'admin', 'teacher'), wrap((req, res) => {
  const b = required(req.body, ['student_id', 'date']);
  if (!ownsStudent(req, b.student_id)) throw bad('student not found', 404);
  const stu = get('SELECT id FROM students WHERE id = ? AND school_id = ?', b.student_id, req.schoolId);
  if (!stu) throw bad('student not found', 404);
  if (b.teacher_id && !get('SELECT id FROM teachers WHERE id = ? AND school_id = ?', b.teacher_id, req.schoolId)) {
    throw bad('teacher not found', 404);
  }
  // the history is ordered by this column and compared as text, so a non-date sorts
  // wherever its bytes fall — "พรุ่งนี้" outranked every real date and showed up as the
  // student's most recent assessment
  const date = String(b.date).slice(0, 10);
  if (!ISO_DATE.test(date)) throw bad('รูปแบบวันที่ไม่ถูกต้อง (YYYY-MM-DD)');
  const category = b.category || null;
  const scores = cleanScores(b.scores, rubricFor(req.schoolId, category));
  if (!Object.keys(scores).length) throw bad('ต้องให้คะแนนอย่างน้อย 1 เกณฑ์ (ตามเกณฑ์ประเมินของโรงเรียน)');
  if (Object.keys(scores).length > MAX_CRITERIA) throw bad(`ให้คะแนนได้สูงสุด ${MAX_CRITERIA} เกณฑ์`);
  const result = run(
    `INSERT INTO assessments (school_id, student_id, category, date, scores_json, note, teacher_id)
     VALUES (?,?,?,?,?,?,?)`,
    req.schoolId, stu.id, category, date,
    JSON.stringify(scores), (b.note && String(b.note).trim().slice(0, 300)) || null, b.teacher_id || null);
  const a = get('SELECT * FROM assessments WHERE id = ?', Number(result.lastInsertRowid));
  res.status(201).json({
    id: a.id, category: a.category, date: a.date, scores, note: a.note || null, created_at: a.created_at,
  });
}));

// DELETE /api/assessments/:id — remove an assessment (owner/admin/teacher)
r.delete('/:id', requireRole('owner', 'admin', 'teacher'), wrap((req, res) => {
  const a = get('SELECT id, student_id FROM assessments WHERE id = ? AND school_id = ?', req.params.id, req.schoolId);
  if (!a) throw bad('assessment not found', 404);
  if (!ownsStudent(req, a.student_id)) throw bad('assessment not found', 404);
  run('DELETE FROM assessments WHERE id = ?', a.id);
  res.json({ ok: true });
}));

export default r;
