// Starting subjects for a new school, chosen from the class type picked at sign-up.
// Stored in schools.categories_json in the same shape the Settings → ประเภทวิชา editor
// writes ({ key, label, icon, color, room }), so owners edit them there like any other.
// Only applied at registration: existing schools keep whatever they have.

// Keys are ASCII and stable — students/slots/invoices reference subjects by key.
// Music reuses the long-standing default keys (piano/guitar/sing) on purpose.
const S = (key, label, icon, color, room) => ({ key, label, icon, color, room: room || label });

export const SUBJECT_PRESETS = {
  music: [
    S('piano',  'เปียโน',    '🎹', '#3B82F6', 'ห้องเปียโน'),
    S('guitar', 'กีตาร์',     '🎸', '#10B981', 'ห้องกีตาร์'),
    S('sing',   'ร้องเพลง',   '🎤', '#F97316', 'ห้องร้องเพลง'),
    S('drums',  'กลอง',      '🥁', '#EF4444', 'ห้องกลอง'),
    S('violin', 'ไวโอลิน',    '🎻', '#8B5CF6', 'ห้องไวโอลิน'),
  ],
  art: [
    S('drawing',     'วาดเส้น',       '✏️', '#3B82F6'),
    S('watercolor',  'สีน้ำ',          '🖌️', '#06B6D4'),
    S('acrylic',     'สีอะคริลิก',      '🎨', '#F97316'),
    S('digital_art', 'ดิจิทัลอาร์ต',    '💻', '#8B5CF6'),
  ],
  performance: [
    S('ballet',  'บัลเลต์',  '🩰', '#EC4899', 'สตูดิโอเต้น'),
    S('hiphop',  'ฮิปฮอป',  '🕺', '#F97316', 'สตูดิโอเต้น'),
    S('jazz',    'แจ๊ส',     '💃', '#8B5CF6', 'สตูดิโอเต้น'),
    S('acting',  'การแสดง', '🎭', '#10B981', 'ห้องการแสดง'),
  ],
  language: [
    S('english',  'ภาษาอังกฤษ', '🇬🇧', '#3B82F6'),
    S('chinese',  'ภาษาจีน',    '🇨🇳', '#EF4444'),
    S('japanese', 'ภาษาญี่ปุ่น',  '🇯🇵', '#EC4899'),
    S('korean',   'ภาษาเกาหลี', '🇰🇷', '#6366F1'),
  ],
  academic: [
    S('math',    'คณิตศาสตร์',  '➗', '#3B82F6'),
    S('science', 'วิทยาศาสตร์', '🔬', '#10B981'),
    S('english', 'ภาษาอังกฤษ', '🔤', '#F97316'),
    S('thai',    'ภาษาไทย',    '📖', '#EF4444'),
    S('social',  'สังคมศึกษา',  '🌏', '#8B5CF6'),
  ],
  sports: [
    S('swimming',  'ว่ายน้ำ',    '🏊', '#0EA5E9', 'สระว่ายน้ำ'),
    S('football',  'ฟุตบอล',    '⚽', '#10B981', 'สนามฟุตบอล'),
    S('badminton', 'แบดมินตัน', '🏸', '#F97316', 'คอร์ตแบด'),
    S('tennis',    'เทนนิส',    '🎾', '#84CC16', 'คอร์ตเทนนิส'),
  ],
};

// School types the app knows (same keys as SKD_SCHOOL_TYPES in assets/app.jsx).
const TYPE_KEYS = ['music', 'art', 'performance', 'language', 'academic', 'sports', 'other'];

// The sign-up form used to post its Thai option text; accept those too.
const LEGACY_TYPES = {
  'ดนตรี': 'music',
  'เต้น': 'performance',
  'ศิลปะ': 'art',
  'วิชาการ (ติวเตอร์)': 'academic',
  'อื่น ๆ': 'other',
  'หลายประเภท': null, // mixed school → no single type, keep the general default subjects
  'mixed': null,       // same, from the current form
};

// Normalise whatever the sign-up sent into a known type key (or null).
export function schoolTypeKey(raw) {
  if (raw == null) return null;
  const v = String(raw).trim();
  if (!v) return null;
  if (TYPE_KEYS.includes(v)) return v;
  if (Object.prototype.hasOwnProperty.call(LEGACY_TYPES, v)) return LEGACY_TYPES[v];
  return null;
}

// categories_json value for a new school of this type, or null to keep the app default.
export function presetCategoriesJson(typeKey) {
  const p = typeKey && SUBJECT_PRESETS[typeKey];
  return p ? JSON.stringify(p) : null;
}
