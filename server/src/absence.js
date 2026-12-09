// Parent-reported absences ("แจ้งลา"). Stored as class_confirmations.status = 'cancelled'
// for (student, date) — the same row the LINE reminder's "ลา" button writes, so the
// dashboard card and the check-in screen show it either way. Reporting an absence does
// NOT change the student's remaining sessions; it is a heads-up for the school.
import { all, get, run } from './db.js';
import { addDaysISO, minutesUntilBkk, todayBkk } from './util.js';
import { holidayOn } from './routes/schedule.js';

export const ABSENCE_WINDOW_DAYS = 14;

const dowOf = (date) => (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7; // Mon=0..Sun=6

// The student's classes on one date: recurring weekly slots (minus a cancellation that
// date; none on a school holiday) plus one-off make-ups booked for that date.
export function classesOn(schoolId, studentId, date) {
  const recurring = holidayOn(schoolId, date) ? [] : all(
    `SELECT sl.start_min, sl.end_min, sl.category, sl.teacher_id, t.name AS teacher_name
       FROM slot_students ss
       JOIN schedule_slots sl ON sl.id = ss.slot_id
       LEFT JOIN teachers t ON t.id = sl.teacher_id
      WHERE ss.student_id = ? AND sl.school_id = ? AND sl.day_of_week = ?
        AND NOT EXISTS (SELECT 1 FROM schedule_exceptions e
                         WHERE e.slot_id = sl.id AND e.type = 'cancel' AND e.date = ?)`,
    studentId, schoolId, dowOf(date), date);
  const makeups = all(
    `SELECT e.start_min, e.end_min, e.category, e.teacher_id, t.name AS teacher_name
       FROM schedule_exceptions e
       LEFT JOIN teachers t ON t.id = e.teacher_id
      WHERE e.school_id = ? AND e.student_id = ? AND e.type = 'makeup' AND e.date = ?`,
    schoolId, studentId, date);
  return [...recurring, ...makeups].sort((a, b) => (a.start_min || 0) - (b.start_min || 0));
}

// Class days a parent can still report (or un-report) an absence for: from today through
// the next ABSENCE_WINDOW_DAYS days, until the day's first class starts.
export function absenceDays(schoolId, studentId) {
  const today = todayBkk();
  const status = {};
  all(`SELECT date, status FROM class_confirmations
        WHERE school_id = ? AND student_id = ? AND date >= ? AND date <= ?`,
    schoolId, studentId, today, addDaysISO(ABSENCE_WINDOW_DAYS - 1, today))
    .forEach((c) => { status[c.date] = c.status; });
  const out = [];
  for (let i = 0; i < ABSENCE_WINDOW_DAYS; i++) {
    const date = addDaysISO(i, today);
    const classes = classesOn(schoolId, studentId, date);
    if (!classes.length) continue;
    if (minutesUntilBkk(date, classes[0].start_min) <= 0) continue; // first class already started
    out.push({
      date,
      absent: status[date] === 'cancelled',
      classes: classes.map((c) => ({ start_min: c.start_min, end_min: c.end_min, category: c.category, teacher_name: c.teacher_name || null })),
    });
  }
  return out;
}

// Mark (absent=true) or clear (absent=false) the absence for one class day.
// Returns the class day as absenceDays() would, or throws a message for the parent.
export function setAbsence(schoolId, studentId, date, absent) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('วันที่ไม่ถูกต้อง');
  const day = absenceDays(schoolId, studentId).find((d) => d.date === date);
  if (!day) throw new Error('แจ้งลาวันนี้ไม่ได้แล้ว — คาบเริ่มไปแล้วหรือไม่มีเรียนวันนั้น');
  if (absent) {
    run(`INSERT INTO class_confirmations (school_id, student_id, date, status, responded_at)
           VALUES (?,?,?,'cancelled',datetime('now'))
         ON CONFLICT(student_id, date) DO UPDATE SET status = 'cancelled', responded_at = datetime('now')`,
      schoolId, studentId, date);
  } else {
    // undo: back to "no reply yet" (the reminder may still ask them to confirm)
    run(`DELETE FROM class_confirmations WHERE school_id = ? AND student_id = ? AND date = ? AND status = 'cancelled'`,
      schoolId, studentId, date);
  }
  return { ...day, absent: !!absent, changed: day.absent !== !!absent };
}

// Teachers who teach this student on that date (for the "t_absent" teacher alert).
export function teacherIdsOn(schoolId, studentId, date) {
  return [...new Set(classesOn(schoolId, studentId, date).map((c) => c.teacher_id).filter(Boolean))];
}

export function studentInSchool(schoolId, studentId) {
  return get('SELECT * FROM students WHERE id = ? AND school_id = ?', studentId, schoolId);
}
