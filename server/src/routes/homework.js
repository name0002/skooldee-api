import { Router } from 'express';
import { all, get, run } from '../db.js';
import { wrap, required, bad, recipientWords } from '../util.js';
import { pushToParent } from '../line-push.js';
import { requirePage, requireFeature, ownStudentIds } from '../auth.js';

const r = Router();

const canManage = requirePage('homework', 'manage');
const ownsStudent = (req, id) => !req.scopeOwn || ownStudentIds(req.schoolId, req.teacherId).includes(Number(id));

// The only statuses the app writes. Anything else and the assignment matches no tab in the
// UI — it disappears from "รอส่ง" and "ส่งแล้ว" alike. ('overdue' is derived from due_date,
// never stored, but it is accepted so any legacy row carrying it can still be written back.)
const HW_STATUSES = ['pending', 'done', 'overdue'];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// "พฤ. 17 ธ.ค. 2569" — how the app shows dates (skdDateLabel); parents shouldn't get raw ISO
const TH_MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TH_DOW = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const thDate = (iso) => {
  if (!ISO_DATE.test(iso || '')) return iso || '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${TH_DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${TH_MON[m - 1]} ${y + 543}`;
};
const TITLE_MAX = 200;
const DETAIL_MAX = 2000;

// Validate the fields that describe the assignment itself. Rejects rather than truncating:
// silently cutting a teacher's instructions in half is worse than telling them it's too long.
// `due_date` must be a real ISO date because every overdue/sort comparison is a string compare.
function validateHomework(b, { partial = false } = {}) {
  const out = {};
  if (!partial || b.title !== undefined) {
    const title = String(b.title == null ? '' : b.title).trim();
    if (!title) throw bad('ต้องระบุหัวข้อการบ้าน');
    if (title.length > TITLE_MAX) throw bad(`หัวข้อยาวเกินไป (สูงสุด ${TITLE_MAX} ตัวอักษร)`);
    out.title = title;
  }
  if (b.detail !== undefined) {
    const detail = b.detail == null || b.detail === '' ? null : String(b.detail).trim();
    if (detail && detail.length > DETAIL_MAX) throw bad(`รายละเอียดยาวเกินไป (สูงสุด ${DETAIL_MAX} ตัวอักษร)`);
    out.detail = detail || null;
  }
  if (b.due_date !== undefined) {
    const due = b.due_date == null || b.due_date === '' ? null : String(b.due_date).slice(0, 10);
    if (due && !ISO_DATE.test(due)) throw bad('รูปแบบวันกำหนดส่งไม่ถูกต้อง (YYYY-MM-DD)');
    out.due_date = due;
  }
  if (b.status !== undefined) {
    if (!HW_STATUSES.includes(b.status)) throw bad(`สถานะไม่ถูกต้อง (รับเฉพาะ ${HW_STATUSES.join(' | ')})`);
    out.status = b.status;
  }
  return out;
}

// GET /api/homework?status=pending
r.get('/', wrap((req, res) => {
  let rows = all(
    `SELECT h.*, s.name AS student_name FROM homework h
       JOIN students s ON s.id = h.student_id
      WHERE h.school_id = ? ORDER BY h.created_at DESC`, req.schoolId);
  if (req.scopeOwn) {
    const own = new Set(ownStudentIds(req.schoolId, req.teacherId));
    rows = rows.filter((h) => own.has(h.student_id));
  }
  if (req.query.status) rows = rows.filter((h) => h.status === req.query.status);
  res.json(rows);
}));

// POST /api/homework — assign. notify=true sends a LINE message to the linked parent now.
r.post('/', canManage, requireFeature('homework', 'การบ้านใช้ได้ในแผน ACADEMY ขึ้นไป — อัปเกรดเพื่อเปิดใช้งาน'), wrap(async (req, res) => {
  const b = required(req.body, ['student_id', 'title']);
  if (!ownsStudent(req, b.student_id)) throw bad('student not found', 404);
  const student = get('SELECT id, name, nickname, recipient_type, age, honorific FROM students WHERE id = ? AND school_id = ?', b.student_id, req.schoolId);
  if (!student) throw bad('student not found', 404);
  const v = validateHomework(b);
  // notified starts at 0 and is only set once LINE actually accepted the push — stamping it
  // up-front meant a school with no LINE token (or an unlinked parent, or a lapsed plan) saw
  // "แจ้งแล้ว" against a message that never left the building
  const result = run(
    'INSERT INTO homework (school_id, student_id, title, detail, due_date, notified) VALUES (?,?,?,?,?,0)',
    req.schoolId, b.student_id, v.title, v.detail ?? null, v.due_date ?? null);
  let hw = get('SELECT * FROM homework WHERE id = ?', Number(result.lastInsertRowid));

  // explicit "notify" → push to parent's LINE right away (not gated by opt-in prefs)
  let line = null;
  if (b.notify) {
    const name = student.nickname || student.name;
    const w = recipientWords(student.recipient_type, name, student.age, student.honorific);
    let text = b.message;                         // explicit client-supplied message wins
    if (!text) {
      const sch = get('SELECT homework_message_template FROM schools WHERE id = ?', req.schoolId);
      const tpl = sch && sch.homework_message_template && sch.homework_message_template.trim();
      if (tpl) {
        // school's custom template — placeholders resolve per-student (relationship-aware)
        // no due date → drop a line that only says "ส่งภายใน {กำหนดส่ง}" (same as the app's LINE button)
        text = (v.due_date ? tpl : tpl.replace(/^[^\n{}]*\{กำหนดส่ง\}[^\n{}]*\n?/gm, ''))
          .replace(/\{ผู้รับ\}/g, w.greet)
          .replace(/\{ชื่อ\}/g, name || '')
          .replace(/\{หัวข้อ\}/g, v.title)
          .replace(/\{รายละเอียด\}/g, v.detail || '')
          .replace(/\{กำหนดส่ง\}/g, thDate(v.due_date))
          .replace(/[ \t]*\n{3,}/g, '\n\n');       // tidy blank lines left by empty placeholders
      } else {
        // built-in default — "ของน้องX" for guardians, direct for adult self-learners
        const subj = w.isSelf ? 'ค่ะ' : `ของ${w.studentRef}`;
        text =
          `📚 แจ้งการบ้าน${subj}\n\n📝 ${v.title}` +
          (v.detail ? `\n${v.detail}` : '') +
          (v.due_date ? `\n⏰ ส่งภายใน ${thDate(v.due_date)}` : '') +
          `\n\n${w.care}`;
      }
    }
    line = await pushToParent(req.schoolId, student.id, text);
    if (line && line.sent) {
      run('UPDATE homework SET notified = 1 WHERE id = ? AND school_id = ?', hw.id, req.schoolId);
      hw = get('SELECT * FROM homework WHERE id = ?', hw.id);
    }
  }
  // `line` carries { sent, reason } so the client can say "saved, but LINE didn't go out"
  // instead of claiming the parent was told
  res.status(201).json({ ...hw, line });
}));

// PUT /api/homework/templates — replace the school's reusable homework template library.
// Gated by homework:manage (NOT owner/admin) so any teacher who can assign homework can
// curate the library, without exposing the rest of the school settings (PATCH /api/schools).
r.put('/templates', canManage, requireFeature('homework', 'การบ้านใช้ได้ในแผน ACADEMY ขึ้นไป — อัปเกรดเพื่อเปิดใช้งาน'), wrap((req, res) => {
  const raw = req.body.templates;
  const seen = new Set();
  const clean = [];
  if (Array.isArray(raw)) {
    for (const t of raw) {
      if (!t || typeof t !== 'object') continue;
      const title = String(t.title || '').trim().slice(0, 120);
      if (!title) continue;
      const key = title.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      clean.push({ title, detail: String(t.detail || '').trim().slice(0, 500), cat: t.cat ? String(t.cat).slice(0, 40) : null });
      if (clean.length >= 40) break;
    }
  }
  const json = clean.length ? JSON.stringify(clean) : null;
  run('UPDATE schools SET homework_templates_json = ? WHERE id = ?', json, req.schoolId);
  res.json({ homework_templates_json: json, templates: clean });
}));

r.patch('/:id', canManage, wrap((req, res) => {
  const h = get('SELECT * FROM homework WHERE id = ? AND school_id = ?', req.params.id, req.schoolId);
  if (!h) throw bad('homework not found', 404);
  if (!ownsStudent(req, h.student_id)) throw bad('homework not found', 404);
  // same rules as POST — an edit could otherwise reintroduce a status no tab matches, a
  // due date that breaks every comparison, or unbounded text
  const v = validateHomework(req.body, { partial: true });
  const sets = [], vals = [];
  for (const f of ['title', 'detail', 'due_date', 'status']) {
    if (f in v) { sets.push(`${f} = ?`); vals.push(v[f]); }
  }
  if ('notified' in req.body) { sets.push('notified = ?'); vals.push(req.body.notified ? 1 : 0); }
  if (!sets.length) throw bad('no fields to update');
  run(`UPDATE homework SET ${sets.join(', ')} WHERE id = ? AND school_id = ?`, ...vals, h.id, req.schoolId);
  res.json(get('SELECT * FROM homework WHERE id = ?', h.id));
}));

r.delete('/:id', canManage, wrap((req, res) => {
  const h = get('SELECT student_id FROM homework WHERE id = ? AND school_id = ?', req.params.id, req.schoolId);
  if (!h) throw bad('homework not found', 404);
  if (!ownsStudent(req, h.student_id)) throw bad('homework not found', 404);
  run('DELETE FROM homework WHERE id = ? AND school_id = ?', req.params.id, req.schoolId);
  res.json({ ok: true });
}));

export default r;
