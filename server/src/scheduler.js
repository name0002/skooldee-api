// Lightweight in-process daily scheduler (no external cron dependency).
// Fires once per Bangkok day after a target hour; idempotent via app_meta markers,
// so a process restart never double-sends and a missed window catches up next tick.
import { all, get, run } from './db.js';
import { pushRaw, notifyPlatformOwner, pushToParent } from './line-push.js';
import { applyDiscount } from './routes/finance.js';
import { nearLimitInfo, courseExpiryInfo, learnerRef } from './util.js';
import { planAllows } from './plans.js';
import { alertSchoolAdmins } from './email.js';
import { holidayOn } from './routes/schedule.js';

const TARGET_HOUR = Number(process.env.DAILY_NOTIFY_HOUR || 7); // Asia/Bangkok local hour
const TICK_MS = 5 * 60 * 1000; // re-check every 5 minutes
const DOW = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์', 'อาทิตย์'];
const THAI_MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// Current wall-clock in Asia/Bangkok, regardless of server TZ (Railway runs UTC).
function bkkNow() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false,
  }).formatToParts(new Date());
  const m = {}; parts.forEach((p) => { m[p.type] = p.value; });
  const wk = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  const hour = Number(m.hour === '24' ? '0' : m.hour);
  return {
    date: `${m.year}-${m.month}-${m.day}`, ym: `${m.year}-${m.month}`,
    hour, dow: wk[m.weekday], day: Number(m.day),
    mmdd: `${m.month}-${m.day}`, monthIdx: Number(m.month) - 1,
  };
}

const metaGet = (k) => { const r = get('SELECT value FROM app_meta WHERE key = ?', k); return r ? r.value : null; };
const metaSet = (k, v) => run('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?', k, v, v);

function prefs(school) {
  try { return school.notify_prefs ? JSON.parse(school.notify_prefs) : {}; } catch { return {}; }
}

// add N days to a bkkNow-shaped object → { date, dow(Mon=0..Sun=6), day, monthIdx }
function addDays(now, n) {
  const [y, m, d] = now.date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return {
    date: `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`,
    dow: ((now.dow + n) % 7 + 7) % 7,
    day: dt.getUTCDate(), monthIdx: dt.getUTCMonth(),
  };
}

// Labels of the app's built-in default subjects. A school that never customised its
// subjects has categories_json = NULL and its students carry these keys, so without
// this a LINE message read "คอร์สpiano" instead of "คอร์สเปียโน".
const DEFAULT_CAT_LABELS = { piano: 'เปียโน', guitar: 'กีตาร์', sing: 'ร้องเพลง', dance: 'เต้น', art: 'ศิลปะ' };

// resolve a category KEY → human label from the school's categories_json (tolerant of
// both [{key,label}] and {key:{label}} shapes); falls back to the default labels, then the raw key.
function catLabeller(catsJson) {
  let map = { ...DEFAULT_CAT_LABELS };
  try {
    const c = catsJson ? JSON.parse(catsJson) : null;
    if (Array.isArray(c)) c.forEach((x) => { if (x && (x.key || x.id)) map[x.key || x.id] = x.label || x.name || (x.key || x.id); });
    else if (c && typeof c === 'object') Object.entries(c).forEach(([k, v]) => { map[k] = (v && (v.label || v.name)) || k; });
  } catch { map = { ...DEFAULT_CAT_LABELS }; }
  return (key) => (key ? (map[key] || key) : '');
}

// ---- daily jobs: teacher schedule + birthday greetings ----
// (exported for tests — production entry point is tick() below)
export async function runDaily(now) {
  const schools = all("SELECT id, line_token, notify_prefs, categories_json, course_expiry_enabled FROM schools WHERE line_token IS NOT NULL AND line_token != ''");
  for (const school of schools) {
    const p = prefs(school);

    // A school holiday closes the school for the day: the timetable still holds those
    // recurring classes (holidays are non-destructive) but we must not tell a teacher to
    // come in, or a parent that their child has class — the school itself declared it shut.
    const todayHoliday = holidayOn(school.id, now.date);

    // 1) teacher daily teaching schedule
    if (p.t_daily) {
      const teachers = all("SELECT id, name, line_user_id FROM teachers WHERE school_id = ? AND line_user_id IS NOT NULL AND line_user_id != ''", school.id);
      for (const t of teachers) {
        const slots = todayHoliday ? [] : all(
          `SELECT sl.start_min, sl.end_min, sl.category, sl.room,
                  (SELECT GROUP_CONCAT(COALESCE(s.nickname, s.name), ', ')
                     FROM slot_students ss JOIN students s ON s.id = ss.student_id WHERE ss.slot_id = sl.id) AS students
             FROM schedule_slots sl
            WHERE sl.school_id = ? AND sl.teacher_id = ? AND sl.day_of_week = ?
            ORDER BY sl.start_min`, school.id, t.id, now.dow);
        const head = `🗓️ ตารางสอนวันนี้ (${DOW[now.dow]} ${now.day} ${THAI_MON[now.monthIdx]})`;
        const body = slots.length
          ? slots.map((s) => `• ${hhmm(s.start_min)}–${hhmm(s.end_min)} ${s.students || s.category || ''}${s.room ? ` (${s.room})` : ''}`).join('\n')
          : todayHoliday
            ? `🏖️ วันนี้โรงเรียนหยุด (${todayHoliday.title}) — ไม่มีคาบสอนค่ะ`
            : 'วันนี้ไม่มีคาบสอนค่ะ 😊';
        await pushRaw(school.line_token, t.line_user_id, `${head}\n${body}`);
      }
    }

    // 2) student birthday greeting → linked parent (experimental, opt-in)
    if (p.birthday) {
      const kids = all(
        `SELECT id, name, nickname, line_user_id, recipient_type, age, honorific FROM students
          WHERE school_id = ? AND line_user_id IS NOT NULL AND line_user_id != ''
            AND birthday IS NOT NULL AND substr(birthday, 6, 5) = ?`, school.id, now.mmdd);
      for (const s of kids) {
        await pushRaw(school.line_token, s.line_user_id,
          `🎂 สุขสันต์วันเกิด${learnerRef(s)} นะคะ!\nขอให้มีความสุข สุขภาพแข็งแรง เก่ง ๆ และสนุกกับการเรียนทุกวันค่ะ 🎉🎈`);
      }
    }

    // 3) class-confirmation reminder — sent the morning BEFORE class (opt-in).
    if (p.confirm_1d) {
      const tmr = addDays(now, 1);
      const tmrHoliday = holidayOn(school.id, tmr.date);
      const labelOf = catLabeller(school.categories_json);
      const kids = all(
        `SELECT id, name, nickname, line_user_id, recipient_type, age, honorific FROM students
          WHERE school_id = ? AND status = 'active' AND line_user_id IS NOT NULL AND line_user_id != ''`, school.id);
      for (const s of kids) {
        // recurring weekly slots falling on tomorrow's weekday, minus any cancellation on
        // that date — and none at all if tomorrow is a school holiday. A make-up booked
        // ON the holiday is deliberate, so it still gets its confirmation ask.
        const slots = tmrHoliday ? [] : all(
          `SELECT sl.start_min, sl.end_min, sl.category, sl.room, t.name AS teacher_name
             FROM slot_students ss
             JOIN schedule_slots sl ON sl.id = ss.slot_id
             LEFT JOIN teachers t ON t.id = sl.teacher_id
            WHERE ss.student_id = ? AND sl.school_id = ? AND sl.day_of_week = ?
              AND NOT EXISTS (SELECT 1 FROM schedule_exceptions e
                               WHERE e.slot_id = sl.id AND e.type = 'cancel' AND e.date = ?)
            ORDER BY sl.start_min`, s.id, school.id, tmr.dow, tmr.date);
        // one-off make-up classes scheduled specifically for tomorrow
        const makeups = all(
          `SELECT e.start_min, e.end_min, e.category, NULL AS room, t.name AS teacher_name
             FROM schedule_exceptions e LEFT JOIN teachers t ON t.id = e.teacher_id
            WHERE e.school_id = ? AND e.type = 'makeup' AND e.student_id = ? AND e.date = ?
            ORDER BY e.start_min`, school.id, s.id, tmr.date);
        const classes = [...slots, ...makeups].sort((a, b) => (a.start_min || 0) - (b.start_min || 0));
        if (!classes.length) continue;
        const lines = classes
          .map((c) => `• ${hhmm(c.start_min)}–${hhmm(c.end_min)} ${labelOf(c.category)}${c.teacher_name ? ` · ครู${c.teacher_name}` : ''}`)
          .join('\n');
        // one-tap confirm / leave buttons → postback handled by the LINE webhook
        const quickReply = {
          items: [
            { type: 'action', action: { type: 'postback', label: '✅ ยืนยันมาเรียน',
              data: `action=confirm_class&sid=${s.id}&date=${tmr.date}`, displayText: 'ยืนยันมาเรียนค่ะ' } },
            { type: 'action', action: { type: 'postback', label: '🙏 ขอลา/ไม่มา',
              data: `action=cancel_class&sid=${s.id}&date=${tmr.date}`, displayText: 'ขอลาค่ะ' } },
          ],
        };
        await pushRaw(school.line_token, s.line_user_id,
          `📅 พรุ่งนี้ (${DOW[tmr.dow]} ${tmr.day} ${THAI_MON[tmr.monthIdx]}) ${learnerRef(s)} มีเรียนค่ะ\n${lines}\n\nรบกวนกดยืนยัน หรือแจ้งลาล่วงหน้าได้เลยนะคะ 🙏`,
          quickReply);
      }
    }

    // 3b) course-expiry reminder (opt-in, only when the school uses course expiry).
    // Bounded so we never spam: fire only when the soonest course expires in exactly
    // `lead` days (default 7) or today (0). Non-destructive — sessions are never touched.
    if (p.course_expiry && school.course_expiry_enabled) {
      const lead = Number(p.course_expiry_lead || 7);
      const labelOf = catLabeller(school.categories_json);
      const kids = all(
        `SELECT id, name, nickname, category, packages_json, course_expires_at, sessions_remaining, line_user_id, recipient_type, age, honorific
           FROM students WHERE school_id = ? AND status = 'active'
            AND line_user_id IS NOT NULL AND line_user_id != ''`, school.id);
      for (const s of kids) {
        const ce = courseExpiryInfo(s, lead);
        if (!ce.has) continue;
        if (ce.days_left !== lead && ce.days_left !== 0) continue; // only the lead-day and expiry-day marks
        const subj = ce.category ? `คอร์ส${labelOf(ce.category)}` : 'คอร์ส';
        const when = ce.days_left === 0
          ? `${subj}ของ${learnerRef(s)} หมดอายุวันนี้แล้วค่ะ`
          : `${subj}ของ${learnerRef(s)} จะหมดอายุในอีก ${lead} วัน (${ce.expires_at})`;
        await pushRaw(school.line_token, s.line_user_id,
          `⏳ ${when}\nเหลืออีก ${s.sessions_remaining || 0} ครั้ง — รบกวนติดต่อโรงเรียนเพื่อต่อคอร์สก่อนหมดอายุนะคะ 🙏`);
      }
    }
  }

  // 4) trial-expiry warnings (regardless of whether the school has LINE configured):
  //    platform owner gets the 1-day LINE ping (unchanged), and the SCHOOL's own
  //    owner/admins get an email at 3 days out, 1 day out, and the day after expiry —
  //    otherwise the plan lapses and LINE notifications just stop silently.
  //    Exact-date matches + the once-per-day marker keep each notice single-shot.
  const APP_URL = process.env.APP_URL || 'https://skooldee.com';
  const thai = (iso) => { const p = iso.split('-'); return `${Number(p[2])} ${THAI_MON[Number(p[1]) - 1]}`; };
  const in3 = addDays(now, 3), tmr = addDays(now, 1), ytd = addDays(now, -1);
  const trialSchools = all("SELECT id, name, plan_expires FROM schools WHERE plan = 'trial' AND plan_expires IS NOT NULL");
  for (const sch of trialSchools) {
    const exp = sch.plan_expires.slice(0, 10);
    if (exp === tmr.date) {
      await notifyPlatformOwner(`⚠️ ${sch.name} trial หมดอายุพรุ่งนี้ (${tmr.date})`);
    }

    let subject, title, intro;
    if (exp === in3.date) {
      subject = `⏳ ช่วงทดลองใช้จะหมดอายุในอีก 3 วัน — ${sch.name}`;
      title = '⏳ ช่วงทดลองใช้ฟรีจะหมดอายุในอีก 3 วัน';
      intro = `ช่วงทดลองใช้ฟรีของ ${sch.name} จะสิ้นสุดวันที่ ${thai(exp)} หลังจากนั้นระบบจะหยุดส่งแจ้งเตือน LINE และไม่สามารถเพิ่มนักเรียนใหม่ได้`;
    } else if (exp === tmr.date) {
      subject = `⏳ ช่วงทดลองใช้จะหมดอายุพรุ่งนี้ — ${sch.name}`;
      title = '⏳ ช่วงทดลองใช้ฟรีจะหมดอายุพรุ่งนี้';
      intro = `พรุ่งนี้ (${thai(exp)}) เป็นวันสุดท้ายของช่วงทดลองใช้ฟรีของ ${sch.name} — อัปเกรดวันนี้เพื่อใช้งานต่อไม่ขาดตอน`;
    } else if (exp === ytd.date) {
      subject = `❌ ช่วงทดลองใช้หมดอายุแล้ว การแจ้งเตือน LINE หยุดทำงาน — ${sch.name}`;
      title = '❌ ช่วงทดลองใช้หมดอายุแล้ว';
      intro = `ช่วงทดลองใช้ฟรีของ ${sch.name} สิ้นสุดเมื่อวันที่ ${thai(exp)} — ขณะนี้ผู้ปกครองและครูไม่ได้รับแจ้งเตือน LINE แล้ว และไม่สามารถเพิ่มนักเรียนใหม่ได้ ข้อมูลทั้งหมดยังอยู่ครบ อัปเกรดเมื่อไหร่ก็ใช้งานต่อได้ทันที`;
    } else continue;

    alertSchoolAdmins(sch.id, {
      subject, title, intro,
      rows: [
        ['วันหมดอายุ', thai(exp)],
        ['สิ่งที่หยุดทำงานเมื่อหมดอายุ', 'แจ้งเตือน LINE ถึงผู้ปกครอง/ครู · บิลอัตโนมัติ · การเพิ่มนักเรียนใหม่'],
        ['ข้อมูลนักเรียน/การเงิน', 'ยังอยู่ครบ ไม่ถูกลบ'],
      ],
      ctaLabel: 'เลือกแพ็กเกจ →',
      ctaUrl: `${APP_URL}/app.html`,
      hint: 'อัปเกรดได้ในแอป: ตั้งค่า → แพ็กเกจของฉัน (ชำระผ่านบัตรได้ทันที)',
    }).catch(() => {});
  }

  // 5) usage-based recurring auto-billing (runs for ALL schools, not just LINE ones)
  await runAutoBilling();
}

// ---- usage-based recurring billing -----------------------------------------
// For every active student with auto-billing on, once their sessions drop to the
// near-limit threshold, auto-issue the renewal invoice — carrying the student's own
// stored discount — and (if linked) push the parent a LINE bill with the portal link.
// Self-resetting: an open invoice for the same package blocks re-issue; once it's paid,
// applyRenewal tops up the sessions so the student is no longer near-limit. Issuing a
// ฿0 invoice (a 100%-discount/scholarship student) is skipped.
export async function runAutoBilling() {
  const APP_URL = process.env.APP_URL || 'https://skooldee.com';
  const schools = all('SELECT id, near_limit_threshold, plan, plan_expires FROM schools');
  for (const school of schools) {
    if (!planAllows(school, 'autobill')) continue; // auto-billing is an ACADEMY+ feature
    const threshold = school.near_limit_threshold || 2;
    const students = all(
      `SELECT * FROM students WHERE school_id = ? AND billing_enabled = 1 AND status = 'active'
         AND billing_package_id IS NOT NULL`, school.id);
    for (const s of students) {
      try {
        if (!nearLimitInfo(s, threshold).near) continue; // still has sessions — nothing to bill
        // don't stack: skip if any open invoice for THIS package already exists (auto or manual)
        const open = get(
          `SELECT id FROM invoices WHERE school_id = ? AND student_id = ? AND package_id = ?
             AND status IN ('unpaid','pending_verification') LIMIT 1`, school.id, s.id, s.billing_package_id);
        if (open) continue;
        const pkg = get('SELECT * FROM packages WHERE id = ? AND school_id = ?', s.billing_package_id, school.id);
        if (!pkg) {
          // shouldn't happen now that deleting a package in use is blocked, but a config
          // left dangling from before would otherwise stop billing in total silence
          console.warn(`[auto-billing] student ${s.id} points at missing package ${s.billing_package_id} — not billed`);
          continue;
        }
        const { subtotal, dtype, dval, amount } = applyDiscount(pkg.price, s.billing_discount_type, s.billing_discount_value);
        if (amount <= 0) continue; // free / 100%-discount student — don't issue a ฿0 invoice
        const category = s.billing_category || s.category || null;
        run(
          `INSERT INTO invoices (school_id, student_id, package_id, amount, status, note, payment_method,
             subtotal, discount_type, discount_value, category, auto_billed)
           VALUES (?,?,?,?,'unpaid',?, 'qr', ?,?,?,?, 1)`,
          school.id, s.id, pkg.id, amount, 'ออกบิลอัตโนมัติ (คาบใกล้หมด)', subtotal, dtype, dval, category);
        // notify the linked parent (plan + LINE-link gated inside pushToParent)
        const portal = `${APP_URL}/parent.html?token=${s.parent_token}`;
        const discNote = dtype ? '\n(หักส่วนลดประจำตัวแล้ว)' : '';
        await pushToParent(school.id, s.id,
          `🧾 ใบแจ้งหนี้ค่าเรียนรอบใหม่ของ${learnerRef(s)}\nจำนวน ฿${Number(amount).toLocaleString()}${discNote}\nชำระเงิน / แนบสลิปได้ที่ 👉 ${portal}`);
      } catch (e) { console.warn('[auto-billing] student', s.id, e && e.message); }
    }
  }
}

// ---- monthly job: teacher pay summary for the previous month (fires on the 1st) ----
async function runMonthly(prevYm) {
  const schools = all("SELECT id, line_token, notify_prefs FROM schools WHERE line_token IS NOT NULL AND line_token != ''");
  for (const school of schools) {
    const p = prefs(school);
    if (!p.t_monthly) continue;
    const teachers = all("SELECT * FROM teachers WHERE school_id = ? AND line_user_id IS NOT NULL AND line_user_id != ''", school.id);
    for (const t of teachers) {
      const { sessions, minutes, pay } = teacherMonth(school.id, t, prevYm);
      if (sessions === 0) continue;
      const [yy, mm] = prevYm.split('-');
      await pushRaw(school.line_token, t.line_user_id,
        `💰 สรุปค่าสอนเดือน ${THAI_MON[Number(mm) - 1]} ${Number(yy) + 543}\n` +
        `• สอนจริง ${sessions} คาบ · ${(minutes / 60).toFixed(1)} ชม.\n` +
        `• ค่าสอนรวม ฿${pay.toLocaleString()}\n\nขอบคุณสำหรับการสอนเดือนนี้นะคะ 🙏`);
    }
  }
}

// compact attendance-based pay for one teacher in a month (mirrors /payslip core)
function teacherMonth(schoolId, t, month) {
  const defRate = t.hourly_rate || 0;
  let minutes = 0, pay = 0, sessions = 0;
  // matches /payslip: credit the teacher recorded on the mark, not the slot's current owner
  const slotRows = all(
    `SELECT sl.start_min, sl.end_min, sl.rate AS rate,
            SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) AS present
       FROM attendance a JOIN schedule_slots sl ON sl.id = a.slot_id
      WHERE COALESCE(a.teacher_id, sl.teacher_id) = ? AND a.school_id = ? AND substr(a.date,1,7) = ?
      GROUP BY a.slot_id, a.date`, t.id, schoolId, month);
  const exRows = all(
    `SELECT e.start_min, e.end_min, e.rate AS rate,
            SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) AS present
       FROM attendance a JOIN schedule_exceptions e ON e.id = a.exception_id
      WHERE COALESCE(a.teacher_id, e.teacher_id) = ? AND e.type = 'makeup' AND a.school_id = ? AND substr(a.date,1,7) = ?
      GROUP BY e.id`, t.id, schoolId, month);
  for (const row of [...slotRows, ...exRows]) {
    if (!row.present) continue;
    const dur = (row.end_min || 0) - (row.start_min || 0);
    const rate = (row.rate != null) ? row.rate : defRate;
    minutes += dur; pay += (dur / 60) * rate; sessions += 1;
  }
  return { sessions, minutes, pay: Math.round(pay) };
}

function prevMonthOf(ym) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, 1)); d.setUTCMonth(d.getUTCMonth() - 1);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function tick() {
  try {
    const now = bkkNow();
    if (now.hour < TARGET_HOUR) return;
    if (metaGet('cron_daily_last') !== now.date) {
      await runDaily(now);
      metaSet('cron_daily_last', now.date);
    }
    // monthly summary on the 1st, for the month that just ended
    if (now.day === 1 && metaGet('cron_monthly_last') !== now.ym) {
      await runMonthly(prevMonthOf(now.ym));
      metaSet('cron_monthly_last', now.ym);
    }
  } catch (e) { console.warn('[scheduler] tick error', e && e.message); }
}

export function startScheduler() {
  setTimeout(tick, 15 * 1000); // first check shortly after boot
  setInterval(tick, TICK_MS);
  console.log(`[scheduler] daily notifications armed (Asia/Bangkok ≥ ${TARGET_HOUR}:00)`);
}
