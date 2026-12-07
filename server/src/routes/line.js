import { Router } from 'express';
import crypto from 'crypto';
import { all, get, run } from '../db.js';
import { maybeNotifyTeacher } from '../line-push.js';
import { learnerRef } from '../util.js';

const r = Router();

/**
 * POST /api/line/webhook/:schoolId — LINE Messaging API webhook (PUBLIC, no JWT).
 * Each school configures this exact URL (with its own id) in the LINE Developers
 * Console, so we know which school an incoming event belongs to.
 *
 * Linking flow:
 *   1. Parent adds the school's Official Account as friend  → 'follow' event
 *      → we ask them to send their child's "รหัสเชื่อมต่อ" (= student.referral_code)
 *   2. Parent sends the code                                → 'message' event
 *      → match code to a student in that school, store source.userId in
 *        students.line_user_id, and confirm.
 */
r.post('/webhook/:schoolId', async (req, res) => {
  const sid = Number(req.params.schoolId);
  const school = get('SELECT line_token, line_secret, line_welcome_enabled, line_welcome_message, owner_link_code, slug FROM schools WHERE id = ?', sid);
  if (!school) return res.sendStatus(404);

  // SECURITY: every webhook event MUST carry a valid LINE signature. Without a channel
  // secret we cannot authenticate the caller, so we refuse to process events — otherwise
  // anyone who knows the (sequential) schoolId in this URL could POST forged events and
  // hijack a student's LINE link. A school must configure line_secret alongside line_token.
  if (!school.line_secret || !req.rawBody) return res.sendStatus(403);
  const expected = crypto.createHmac('sha256', school.line_secret).update(req.rawBody).digest('base64');
  const got = req.get('X-Line-Signature') || '';
  const a = Buffer.from(expected), b = Buffer.from(got);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.sendStatus(403);

  const events = (req.body && req.body.events) || [];
  for (const ev of events) {
    const userId = ev.source && ev.source.userId;
    if (!userId) continue;

    if (ev.type === 'follow') {
      await reply(school.line_token, ev.replyToken,
        'สวัสดีค่ะ 🎵 ขอบคุณที่เพิ่มเพื่อน!\n\nกรุณาพิมพ์ "รหัสเชื่อมต่อ" ของบุตรหลาน (ขอได้จากทางโรงเรียน) เพื่อเริ่มรับแจ้งเตือนการบ้านและข่าวสารค่ะ');
    } else if (ev.type === 'postback') {
      const params = new URLSearchParams(ev.postback && ev.postback.data || '');
      const action = params.get('action');
      // parent tapped Confirm / Leave on a class-reminder message
      if (action === 'confirm_class' || action === 'cancel_class') {
        const studentId = Number(params.get('sid'));
        const date = String(params.get('date') || '');
        // security: only the LINE account actually linked to this student may answer
        const stu = get('SELECT id, name, nickname, recipient_type, age, honorific FROM students WHERE id = ? AND school_id = ? AND line_user_id = ?',
          studentId, sid, userId);
        if (!stu || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          await reply(school.line_token, ev.replyToken, 'ขออภัยค่ะ ไม่พบรายการเรียนนี้ในระบบ 🙏');
          continue;
        }
        const status = action === 'confirm_class' ? 'confirmed' : 'cancelled';
        run(`INSERT INTO class_confirmations (school_id, student_id, date, status, responded_at)
               VALUES (?,?,?,?,datetime('now'))
             ON CONFLICT(student_id, date) DO UPDATE SET status = excluded.status, responded_at = datetime('now')`,
          sid, stu.id, date, status);
        const nm = learnerRef(stu);
        if (status === 'confirmed') {
          await reply(school.line_token, ev.replyToken, `รับทราบค่ะ ✓ ยืนยันการมาเรียนของ${nm} แล้วนะคะ ไว้เจอกันค่ะ 😊`);
        } else {
          await reply(school.line_token, ev.replyToken, `รับทราบการลาของ${nm} ค่ะ 🙏 ทางโรงเรียนจะแจ้งครูให้นะคะ`);
          // alert the student's teacher(s) for that weekday (gated by the t_absent pref)
          const dow = (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7; // → Mon=0..Sun=6
          const teachers = all(
            `SELECT DISTINCT sl.teacher_id FROM slot_students ss JOIN schedule_slots sl ON sl.id = ss.slot_id
              WHERE ss.student_id = ? AND sl.school_id = ? AND sl.day_of_week = ? AND sl.teacher_id IS NOT NULL`,
            stu.id, sid, dow);
          for (const t of teachers) {
            await maybeNotifyTeacher(sid, t.teacher_id, 't_absent',
              `🙏 ผู้ปกครองแจ้งลาล่วงหน้า: ${nm} จะไม่มาเรียนวันที่ ${date} ค่ะ`);
          }
        }
      } else if (action === 'packages') {
        // Rich Menu "course balance" button → reply with remaining sessions per child.
        await replyPackages(school.line_token, ev.replyToken, sid, userId);
      } else if (action === 'parent_portal') {
        await replyParentPortal(school.line_token, ev.replyToken, sid, userId);
      } else if (action === 'booking') {
        await replyBooking(school.line_token, ev.replyToken, sid, userId, school.slug);
      }
    } else if (ev.type === 'message' && ev.message && ev.message.type === 'text') {
      const raw = String(ev.message.text || '').trim();
      const code = raw.toUpperCase();

      // Rich Menu buttons are configured to SEND THEIR LABEL AS TEXT (not as a postback),
      // so a tap arrives here as a plain Thai message. Route those known menu phrases to the
      // same handlers as the postback actions — otherwise they fail the looksLikeCode check
      // below and the OA stays silent (parents tap "ข้อมูลของฉัน" / "คอร์สคงเหลือ" → no reply).
      if (raw === 'คอร์สคงเหลือ') {
        await replyPackages(school.line_token, ev.replyToken, sid, userId);
        continue;
      }
      if (raw === 'ข้อมูลของฉัน') {
        await replyParentPortal(school.line_token, ev.replyToken, sid, userId);
        continue;
      }
      if (raw === 'จองคลาส') {
        await replyBooking(school.line_token, ev.replyToken, sid, userId, school.slug);
        continue;
      }
      // CRITICAL: only treat a message as a "link code" attempt when it actually looks
      // like one. Parents chatting normally with the school (Thai sentences, messages
      // with spaces) must NOT get an auto-reply — otherwise the OA spams them with
      // "รหัสไม่พบ" over their real conversation. Real codes are either the student
      // referral code (prefix "MARI-") or a teacher code ("T" + 6 hex), or at minimum a
      // single latin-alphanumeric token with no spaces/Thai.
      const looksLikeCode =
        /^MARI-/i.test(raw) ||
        /^T[0-9A-F]{6}$/i.test(raw) ||
        /^[A-Za-z0-9-]{4,16}$/.test(raw);
      if (!looksLikeCode) continue; // free-text chat → stay silent, let the admin reply

      // platform-owner link code is prefixed "OWN-" → the school's own owner linking
      // their personal LINE to receive business notifications (new signups, plan
      // changes, trial expiry, payment failures) through this school's own LINE channel.
      const ownerLinking = code.startsWith('OWN-') && school.owner_link_code &&
        code === String(school.owner_link_code).toUpperCase();
      // admin link codes are prefixed "ADM-" → an owner/admin (users table) linking their
      // personal LINE to receive the same admin alerts they get by email (slip/leave/etc.)
      const admin = (!ownerLinking && code.startsWith('ADM-'))
        ? get("SELECT id, name FROM users WHERE school_id = ? AND UPPER(line_link_code) = ? AND role IN ('owner','admin')", sid, code)
        : null;
      // teacher link codes are prefixed "T" → try teachers first for those
      const teacher = (!ownerLinking && !admin && code.startsWith('T'))
        ? get('SELECT id, name FROM teachers WHERE school_id = ? AND UPPER(link_code) = ?', sid, code)
        : null;
      const stu = (ownerLinking || admin || teacher) ? null : get(
        'SELECT id, name, nickname FROM students WHERE school_id = ? AND UPPER(referral_code) = ?',
        sid, code);
      if (ownerLinking) {
        run('UPDATE schools SET owner_line_id = ?, owner_link_code = NULL WHERE id = ?', userId, sid);
        await reply(school.line_token, ev.replyToken,
          'เชื่อมต่อสำเร็จ ✓\n\nคุณจะได้รับแจ้งเตือนระบบผ่าน LINE นี้ เมื่อมีโรงเรียนสมัครใหม่ อัพเกรด/ดาวน์เกรดแพ็ค trial ใกล้หมดอายุ หรือการชำระเงินล้มเหลวค่ะ 🔔');
      } else if (admin) {
        run('UPDATE users SET line_user_id = ? WHERE id = ?', userId, admin.id);
        const defaultMsg = `เชื่อมต่อสำเร็จ ✓\n\nคุณ${admin.name} จะได้รับแจ้งเตือนสำหรับผู้ดูแล (ใบสมัครใหม่ สลิปโอนเงิน ครูขอลา คำขอเรียนชดเชย ฯลฯ) ผ่าน LINE นี้แล้วค่ะ 🔔`;
        const msg = school.line_welcome_enabled && school.line_welcome_message ? school.line_welcome_message : defaultMsg;
        await reply(school.line_token, ev.replyToken, msg);
      } else if (teacher) {
        run('UPDATE teachers SET line_user_id = ? WHERE id = ?', userId, teacher.id);
        const defaultMsg = `เชื่อมต่อสำเร็จ ✓\n\nครู${teacher.name} จะได้รับแจ้งเตือนตารางสอนและข่าวสารผ่าน LINE นี้แล้วค่ะ 🎉`;
        const msg = school.line_welcome_enabled && school.line_welcome_message ? school.line_welcome_message : defaultMsg;
        await reply(school.line_token, ev.replyToken, msg);
      } else if (stu) {
        run('UPDATE students SET line_user_id = ? WHERE id = ?', userId, stu.id);
        const defaultMsg = `เชื่อมต่อสำเร็จ ✓\n\nคุณจะได้รับแจ้งเตือนของ ${stu.nickname || stu.name} ผ่าน LINE นี้แล้วค่ะ 🎉`;
        const msg = school.line_welcome_enabled && school.line_welcome_message ? school.line_welcome_message : defaultMsg;
        await reply(school.line_token, ev.replyToken, msg);
      } else {
        // it looked like a code but didn't match → soft, helpful reply (not robotic)
        await reply(school.line_token, ev.replyToken,
          'ดูเหมือนรหัสนี้ยังไม่ตรงกับในระบบค่ะ 🙏\nรบกวนตรวจสอบ "รหัสเชื่อมต่อ" จากทางโรงเรียนอีกครั้งนะคะ\n\n(หากต้องการสอบถามเรื่องอื่น พิมพ์ข้อความไว้ได้เลย เดี๋ยวแอดมินมาตอบค่ะ 😊)');
      }
    }
  }
  res.sendStatus(200);
});

// Reply with each linked child's remaining sessions. Shared by the "packages" postback
// and the "คอร์สคงเหลือ" Rich Menu text button.
async function replyPackages(token, replyToken, sid, userId) {
  const students = all(
    'SELECT name, nickname, sessions_remaining, packages_json, recipient_type, age, honorific FROM students WHERE line_user_id = ? AND school_id = ? AND status != ? ORDER BY id',
    userId, sid, 'inactive'
  );
  if (students.length) {
    const lines = students.map((s) => {
      const nm = learnerRef(s);
      let pkgs = [];
      try { if (s.packages_json) { const a = JSON.parse(s.packages_json); if (Array.isArray(a)) pkgs = a; } } catch { /* ignore */ }
      const perSubject = pkgs.filter((p) => p && (p.sessions_total || 0) > 0);
      if (perSubject.length) {
        return `${nm}\n` + perSubject.map((p) => `  • ${p.name || p.category || 'คอร์ส'}: เหลือ ${p.sessions_remaining || 0} ครั้ง`).join('\n');
      }
      return `${nm}: เหลือ ${s.sessions_remaining || 0} ครั้ง`;
    });
    await reply(token, replyToken, `📦 คอร์สคงเหลือ\n\n${lines.join('\n\n')}`);
  } else {
    await reply(token, replyToken,
      'ยังไม่พบข้อมูลในระบบค่ะ 🙏\nรบกวนติดต่อทางโรงเรียนเพื่อขอรหัสเชื่อมต่อก่อนนะคะ');
  }
}

// Reply with the parent-portal link for the family. Shared by the "parent_portal" postback
// and the "ข้อมูลของฉัน" Rich Menu text button.
async function replyParentPortal(token, replyToken, sid, userId) {
  const students = all(
    'SELECT name, nickname, parent_token, recipient_type, age, honorific FROM students WHERE line_user_id = ? AND school_id = ? AND status != ? ORDER BY id',
    userId, sid, 'inactive'
  );
  if (students.length) {
    // one link opens the combined family page (shows every linked child with a switcher)
    const link = `https://skooldee.com/parent?token=${students[0].parent_token}`;
    const names = students.map((s) => learnerRef(s)).join(', ');
    const who = students.length > 1
      ? `ดูข้อมูลบุตรหลานทุกคน (${names}) ได้ที่ลิงก์เดียวค่ะ`
      : `ดูข้อมูล${names}ได้ที่นี่ค่ะ`;
    await reply(token, replyToken,
      `🔗 ${who}\n\n${link}\n\n(กดลิงค์เพื่อเปิดในเบราว์เซอร์)`);
  } else {
    await reply(token, replyToken,
      'ยังไม่พบข้อมูลในระบบค่ะ 🙏\nรบกวนติดต่อทางโรงเรียนเพื่อขอรหัสเชื่อมต่อก่อนนะคะ');
  }
}

// Reply with a booking link. Shared by the "booking" postback and the "จองคลาส" Rich Menu
// text button. A LINKED student's parent gets their child's PERSONAL link (token → shows the
// recurring weekly schedule + lets them request a make-up). Anyone else (a prospect who just
// added the OA) gets the public slug link (trials / open classes). The Rich Menu is shared by
// every follower, so a static URL can't tell the two apart — but the postback knows the userId.
async function replyBooking(token, replyToken, sid, userId, slug) {
  const students = all(
    'SELECT name, nickname, parent_token, recipient_type, age, honorific FROM students WHERE line_user_id = ? AND school_id = ? AND status != ? ORDER BY id',
    userId, sid, 'inactive'
  );
  if (students.length) {
    const lines = students.map((s) =>
      `• ${learnerRef(s)}\nhttps://skooldee.com/book?token=${s.parent_token}`);
    await reply(token, replyToken,
      `🗓️ จองคลาส / เรียนชดเชย\n\nกดลิงก์เพื่อดูตารางเรียนประจำ จองคลาสเพิ่ม หรือแจ้งขอเรียนชดเชยได้เลยค่ะ\n\n${lines.join('\n\n')}\n\n(กดลิงก์เพื่อเปิดในเบราว์เซอร์)`);
  } else {
    const pub = slug ? `https://skooldee.com/book?school=${encodeURIComponent(slug)}` : 'https://skooldee.com';
    await reply(token, replyToken,
      `🗓️ จองคลาสเรียน\n\nดูคลาสที่เปิดให้จองได้ที่นี่ค่ะ\n\n${pub}\n\n(ถ้าเป็นนักเรียนปัจจุบันแต่ยังไม่ได้เชื่อมบัญชี LINE รบกวนขอ "รหัสเชื่อมต่อ" จากทางโรงเรียน เพื่อดูตารางเรียนส่วนตัวและจองเรียนชดเชยนะคะ)`);
  }
}

async function reply(token, replyToken, text) {
  if (!token || !replyToken) return;
  try {
    await fetch('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ replyToken, messages: [{ type: 'text', text }] }),
    });
  } catch { /* webhook must still return 200 to LINE */ }
}

export default r;
