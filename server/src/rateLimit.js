// Tiny in-memory fixed-window rate limiter — no new dependency needed for the
// volume the chat feature expects. NOT shared across multiple server instances;
// fine for a single Railway dyno. Resets on deploy/restart (acceptable here).
const buckets = new Map(); // key -> { count, resetAt }

// Returns a middleware that limits `key(req)` to `max` requests per `windowMs`.
// `message` is what the caller sees on 429 — worth setting per limiter, since "you're
// sending messages too fast" makes no sense on a booking or a login form.
// `key` defaults to the client IP (app.js trusts exactly one proxy hop, so req.ip is the
// real client rather than Railway's edge).
export function rateLimit({ windowMs, max, key = (req) => req.ip, message }) {
  return (req, res, next) => {
    const id = key(req);
    const now = Date.now();
    let bucket = buckets.get(id);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(id, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      const retrySec = Math.ceil((bucket.resetAt - now) / 1000);
      res.set('Retry-After', String(retrySec));
      return res.status(429).json({ error: message || 'ส่งข้อความถี่เกินไป กรุณารอสักครู่' });
    }
    next();
  };
}

// ---- shared limiters for the routes that need no login to reach ----------------
// Bangkok mobile traffic sits behind carrier NAT, so several genuine families can share
// one IP. These are set high enough that normal use never notices and low enough that
// scripted enumeration (phone numbers, booking ids, passwords) stops being practical.

// Everything under /api/public: browsing the booking page, the parent portal, polling.
export const publicBrowseLimit = rateLimit({
  windowMs: 5 * 60 * 1000, max: 300,
  key: (req) => `pub:${req.ip}`,
  message: 'มีการเรียกใช้งานถี่เกินไป กรุณารอสักครู่แล้วลองใหม่ค่ะ',
});

// The public endpoints that change something or that answer "does this identify anyone?" —
// booking, cancelling, make-up requests, and the by-phone booking lookup.
export const publicActionLimit = rateLimit({
  windowMs: 10 * 60 * 1000, max: 30,
  key: (req) => `pubact:${req.ip}`,
  message: 'ทำรายการถี่เกินไป กรุณารอสักครู่แล้วลองใหม่ค่ะ',
});

// Credential endpoints. Keyed on IP, not the submitted email: keying on the account would
// let anyone lock a victim out by spamming their address.
export const authLimit = rateLimit({
  windowMs: 15 * 60 * 1000, max: 20,
  key: (req) => `auth:${req.ip}`,
  message: 'พยายามเข้าสู่ระบบถี่เกินไป กรุณารอสักครู่แล้วลองใหม่ค่ะ',
});

// Periodic sweep so the map doesn't grow forever (chat traffic is low-volume).
setInterval(() => {
  const now = Date.now();
  for (const [id, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(id);
  }
}, 10 * 60 * 1000).unref?.();
