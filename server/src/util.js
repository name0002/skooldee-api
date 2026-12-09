// Small helpers shared by routes.

// Turn a thrown error into a clean 4xx/5xx JSON response.
function sendError(res, err) {
  if (res.headersSent) return; // a response already went out — nothing safe to do
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message || 'server error' });
}

// Wrap an (req,res) handler so thrown errors become clean 400/500 responses.
// Handles BOTH sync handlers and async handlers: an async handler returns a
// promise, so we must also attach a .catch — otherwise a throw after the first
// await becomes an unhandled rejection (no response sent + can crash the process).
export const wrap = (fn) => (req, res) => {
  try {
    const out = fn(req, res);
    if (out && typeof out.then === 'function') out.catch((err) => sendError(res, err));
  } catch (err) {
    sendError(res, err);
  }
};

export function bad(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// Require given fields to be present (non-empty) on body; returns them.
export function required(body, fields) {
  for (const f of fields) {
    if (body[f] === undefined || body[f] === null || body[f] === '') {
      throw bad(`field '${f}' is required`);
    }
  }
  return body;
}

export const hhmm = (min) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// "Today" as YYYY-MM-DD in Asia/Bangkok (fixed UTC+7, no DST — always correct). This is the
// ONLY "today" the app should use: a school day, a payment date and a course expiry are all
// read in Bangkok time. The UTC date rolls over 7 hours early, so between midnight and 07:00
// it is still yesterday — that put payments in the wrong month, dated attendance a day back,
// and shortened every course bought overnight by a day. (A plain UTC `today()` helper used
// to live here; every caller has been moved to this one.)
export const todayBkk = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);

// { y, m } (m = 1-indexed) of todayBkk() — the anchor for "current month" in revenue
// charts/KPIs, so the most recent bucket lines up with the month a Thai owner is actually in.
export function bkkYearMonth() {
  const [y, m] = todayBkk().split('-').map(Number);
  return { y, m };
}

// Minutes from now until a class start time, treating (dateISO, startMin) as Asia/Bangkok
// wall-clock (Thailand has no DST, so a fixed UTC+7 offset is always correct). Negative
// means the class start has already passed.
export function minutesUntilBkk(dateISO, startMin) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const classUTCms = Date.UTC(y, m - 1, d) + (startMin || 0) * 60000 - 7 * 3600000;
  return Math.round((classUTCms - Date.now()) / 60000);
}

// add N days to a YYYY-MM-DD date (or today if omitted) → YYYY-MM-DD. Used to turn a
// package's validity window (valid_days) into a concrete enrollment expiry date.
// Anchored on the Bangkok date, not the UTC one: a course bought at 01:00 Bangkok is still
// UTC "yesterday", so a 30-day package used to expire after 29 days for anyone enrolling
// between midnight and 07:00.
export function addDaysISO(days, from) {
  const base = new Date(((from && /^\d{4}-\d{2}-\d{2}/.test(from)) ? from.slice(0, 10) : todayBkk()) + 'T00:00:00Z');
  base.setUTCDate(base.getUTCDate() + (Number(days) || 0));
  return base.toISOString().slice(0, 10);
}

// Soonest course-expiry status for a student (NON-DESTRUCTIVE — purely informational).
// Looks at each subject's packages_json[].expires_at (only courses that still have sessions
// left), falling back to the aggregate students.course_expires_at. Returns the soonest one so
// the UI can warn about it. `soonDays` = how many days ahead still counts as "expiring soon".
export function courseExpiryInfo(student, soonDays = 7) {
  let items = [];
  try {
    if (student.packages_json) {
      const a = JSON.parse(student.packages_json);
      if (Array.isArray(a)) items = a
        .filter((p) => p && p.expires_at && (p.sessions_remaining || 0) > 0)
        .map((p) => ({ date: String(p.expires_at).slice(0, 10), category: p.category || null, name: p.name || null }));
    }
  } catch { /* malformed → ignore */ }
  if (!items.length && student.course_expires_at && (student.sessions_remaining || 0) > 0) {
    items = [{ date: String(student.course_expires_at).slice(0, 10), category: student.category || null, name: null }];
  }
  if (!items.length) return { has: false };
  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const soonest = items[0];
  // measured against the Bangkok date — against UTC, a course expiring today still read as
  // "1 day left" for anyone looking before 07:00
  const daysLeft = Math.round((new Date(soonest.date + 'T00:00:00Z') - new Date(todayBkk() + 'T00:00:00Z')) / 86400000);
  return {
    has: true, expires_at: soonest.date, category: soonest.category, name: soonest.name,
    expired: daysLeft < 0, days_left: daysLeft, soon: daysLeft >= 0 && daysLeft <= soonDays,
  };
}

// Decide if a student is "near the end of a course".
// For students enrolled in MULTIPLE subjects (packages_json), we must look at each
// subject on its own — otherwise a finished subject is hidden behind the aggregate
// remaining (e.g. piano 0 + guitar 10 → total 10 → looks fine). Returns the WORST
// (lowest-remaining) subject at/under the threshold so the UI can name it.
// Falls back to the aggregate sessions_remaining for single-course students.
export function nearLimitInfo(student, threshold) {
  let pkgs = [];
  try { if (student.packages_json) { const a = JSON.parse(student.packages_json); if (Array.isArray(a)) pkgs = a; } } catch { /* malformed → ignore */ }
  const hits = pkgs
    .filter((p) => p && (p.sessions_total || 0) > 0 && (p.sessions_remaining || 0) <= threshold)
    .sort((a, b) => (a.sessions_remaining || 0) - (b.sessions_remaining || 0));
  if (hits.length) {
    const p = hits[0];
    return { near: true, perSubject: true, remaining: p.sessions_remaining || 0, category: p.category || null, name: p.name || null };
  }
  if (pkgs.length > 1) return { near: false }; // multi-course but every subject is fine
  // single-course / no package breakdown → aggregate
  const rem = student.sessions_remaining || 0;
  if (rem <= threshold) return { near: true, perSubject: false, remaining: rem, category: student.category || null, name: null };
  return { near: false };
}

// Relationship of the LINE recipient → how messages address them and refer to the student.
// Not every student's contact is a parent: some adults learn for themselves, some are
// siblings/relatives. `type`: 'parent' (default) | 'self' | 'sibling' | 'relative'.
//   greet      — salutation referencing the student (e.g. "คุณพ่อคุณแม่ของน้องเอย")
//   studentRef — how to mention the student in the body ("น้องเอย", or "คุณ" when self)
//   care       — closing ask appropriate to the recipient
//   isSelf     — the learner receives their own messages (address directly, no "น้อง")
// `age` tunes the honorific: an adult learner is "คุณ", a child is "น้อง" — never call a
// 46-year-old "น้อง". Unknown age falls back to "น้อง" for guardian-style contacts and
// "คุณ" for self-learners. `honorific` overrides the age guess for the LEARNER ('น้อง' |
// 'พี่' | 'คุณ') — e.g. address an adult as "พี่", not "คุณ". It can also name the PARENT
// directly ('คุณพ่อ' | 'คุณแม่') for a parent-type recipient, replacing the generic
// "คุณพ่อคุณแม่" — these two are independent: which parent is greeted doesn't change
// whether the learner (named in the message body) is a "น้อง" or a "คุณ".
const LEARNER_HONORIFICS = ['น้อง', 'พี่', 'คุณ'];
const PARENT_HONORIFICS = ['คุณพ่อ', 'คุณแม่'];
// Third-person name for the learner in a LINE message ("น้องมิ้น" / "พี่โอ๊ต" / "คุณสมชาย"),
// honouring the school's per-student honorific instead of always saying "น้อง".
// Needs the row's name/nickname + recipient_type, age, honorific.
export function learnerRef(s) {
  return recipientWords(s.recipient_type, s.nickname || s.name, s.age, s.honorific).studentRef;
}

export function recipientWords(type, name, age, honorific) {
  const n = name || '';
  const a = Number(age);
  const known = Number.isFinite(a) && a > 0;
  const ageAdult = known ? a >= 18 : type === 'self';
  const h = LEARNER_HONORIFICS.includes(honorific) ? honorific : (ageAdult ? 'คุณ' : 'น้อง');
  const adult = h !== 'น้อง';                          // anyone not "น้อง" gets grown-up tone
  const ref = `${h}${n}`;                              // third-person name for the learner
  const supervise = adult                              // closing ask, tuned to the learner's age
    ? `ฝากช่วยสนับสนุนการฝึกซ้อมของ${ref}ด้วยนะคะ 😊`
    : `รบกวนช่วยดูแล${ref}ฝึกด้วยนะคะ 😊`;
  switch (type) {
    case 'self':
      return { greet: ref, studentRef: ref, care: 'รบกวนฝึกซ้อมตามนี้ด้วยนะคะ 😊', isSelf: true };
    case 'sibling':
      return { greet: `พี่ของ${ref}`, studentRef: ref, care: supervise, isSelf: false };
    case 'relative':
      return { greet: `ครอบครัวของ${ref}`, studentRef: ref, care: supervise, isSelf: false };
    case 'parent':
    default: {
      const parent = PARENT_HONORIFICS.includes(honorific) ? honorific : 'คุณพ่อคุณแม่';
      return { greet: `${parent}ของ${ref}`, studentRef: ref,
        care: adult ? supervise : `รบกวน${parent}ช่วยดูแล${ref}ฝึกด้วยนะคะ 😊`, isSelf: false };
    }
  }
}

// School URL names (schools.slug). Shared links are /<slug>/join and /<slug>/renew, so a
// slug must not shadow a site page or path, and must be easy to type on a phone.
const RESERVED_SLUGS = new Set([
  '404', 'about', 'admin', 'api', 'app', 'assets', 'book', 'contact', 'demo', 'enroll', 'favicon',
  'functions', 'help', 'index', 'join', 'link', 'login', 'logout', 'manifest', 'parent', 'pricing',
  'privacy', 'register', 'renew', 'robots', 'screenshots', 'scripts', 'server', 'settings', 'signup',
  'sitemap', 'skooldee', 'static', 'support', 'sw', 'teacher', 'terms', 'www',
]);
export function normaliseSlug(raw) {
  return String(raw || '').trim().toLowerCase();
}
// Thai message explaining what's wrong with a slug, or null when it's fine (format only;
// uniqueness is checked by the caller against schools + school_slug_aliases).
export function slugProblem(slug) {
  if (!slug) return 'กรุณากรอก URL โรงเรียน';
  if (slug.length < 3 || slug.length > 40) return 'URL โรงเรียนต้องยาว 3–40 ตัวอักษร';
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return 'ใช้ได้เฉพาะ a-z, 0-9 และขีด (-) ระหว่างคำ';
  if (RESERVED_SLUGS.has(slug)) return 'ชื่อนี้ระบบใช้อยู่แล้ว — ลองชื่ออื่น';
  return null;
}
export function isReservedSlug(slug) { return RESERVED_SLUGS.has(slug); }
