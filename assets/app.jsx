/* ============ skooldee — Auth gate + App shell ============ */

/* ---- one-letter school mark for the sidebar / mobile header ----
   Thai school names nearly all start with "โรงเรียน" / "สถาบัน", so the first
   character made every school "โ". Skip those prefixes and any leading Thai
   pre-vowel (เ แ โ ใ ไ) so the mark is the first real consonant/letter. */
/* ---- school type: stored as a key ('music'), shown as a label ('ดนตรี') ----
   Single source for the Settings dropdown and the sidebar subtitle. Values that
   aren't keys (older sign-ups stored free Thai text) are shown as they are. */
const SKD_SCHOOL_TYPES = [
  { v:'music',       l:'ดนตรี',             icon:'🎵' },
  { v:'art',         l:'ศิลปะ / วาดรูป',      icon:'🎨' },
  { v:'performance', l:'การแสดง / เต้นรำ',    icon:'🎭' },
  { v:'language',    l:'ภาษา',              icon:'🗣️' },
  { v:'academic',    l:'วิชาการ / กวดวิชา',   icon:'📚' },
  { v:'sports',      l:'กีฬา',              icon:'⚽' },
  { v:'other',       l:'อื่นๆ',              icon:'' },
];
function skdSchoolTypeLabel(v){
  if(!v) return '';
  const hit = SKD_SCHOOL_TYPES.find(x=>x.v===v);
  return hit ? t(hit.l) : String(v);
}

function skdSchoolMark(name){
  let s = String(name||'').trim().replace(/^(โรงเรียน|สถาบัน|ศูนย์)\s*/, '');
  s = s.replace(/^[เ-ไ]/, '');
  return (s[0] || String(name||'S').trim()[0] || 'S').toUpperCase();
}

/* ---- map API student object → DATA.STUDENTS format ---- */
function mapStudent(s){
  return {
    id:'s'+s.id, _dbId:s.id,
    name:s.name, full:s.name,
    nickname:s.nickname||null, age:s.age||'-',
    cats:(function(){ try{ if(s.categories_json){ var a=JSON.parse(s.categories_json); if(Array.isArray(a)&&a.length) return a; } }catch(e){} return s.category?[s.category]:[]; })(),
    category:s.category||null,
    teacher:s.teacher_name||'-',
    status:s.status||'active',
    balance:s.balance_due||0,
    pkg:s.sessions_total||0, dur:60,
    remaining:s.sessions_remaining||0,
    joined:(s.created_at||'').slice(0,10),
    phone:s.parent_phone||'-',
    guardian:s.parent_name||'-',
    line_id:s.line_id||null,
    lineLinked:!!s.line_user_id,
    lineName:s.line_display_name||null,
    points:s.points||0,
    referral_code:s.referral_code||null,
    parent_token:s.parent_token||null,
    goal:s.goal||null,
    lead_source:s.lead_source||null,
    email:s.email||null,
    birthday:s.birthday||null,
    recipient:s.recipient_type||'parent',
    honorific:s.honorific||'auto',
    billing_enabled:!!s.billing_enabled,
    billing_package_id:s.billing_package_id||null,
    billing_category:s.billing_category||null,
    billing_discount_type:s.billing_discount_type||null,
    billing_discount_value:s.billing_discount_value||0,
    packages:(function(){ try{ if(s.packages_json){ var a=JSON.parse(s.packages_json); if(Array.isArray(a)) return a; } }catch(e){} return []; })(),
    course_expires_at:s.course_expires_at||null,
    course_expired:!!s.course_expired,
    course_expires_soon:!!s.course_expires_soon,
    course_expiry_days:(s.course_expiry_days!=null?s.course_expiry_days:null),
    course_expiry_subject:s.course_expiry_subject||null,
  };
}

/* ---- map API schedule slot → DATA.TODAY format ---- */
function mapApiSlot(slot){
  var cat     = slot.category||'piano';
  var catData = DATA.CATS[cat]||Object.values(DATA.CATS)[0]||{};
  var stuArr  = slot.students||[];
  var stuName = slot.is_group && stuArr.length>1
    ? 'กลุ่ม ('+stuArr.length+' คน)' : stuArr.length ? stuArr[0].name : (slot.title||catData.label||cat);
  var now2 = new Date(); var nowMin2 = now2.getHours()*60+now2.getMinutes();
  var s = slot.start_min||0, e = slot.end_min||0;
  return {
    _slotId: slot.id, _studentDbIds: stuArr.map(function(x){ return x.id; }),
    // the roster itself, not just the ids — the check-in page splits a group class into
    // one markable row per student, so it needs each student's name
    _students: stuArr,
    _teacherDbId: slot.teacher_id||null,
    time: slot.start, end: slot.end, cat: cat,
    teacher: slot.teacher_name||'-', student: stuName,
    room: slot.room||catData.room||'-',
    status: nowMin2>=e ? 'done' : nowMin2>=s ? 'now' : 'next',
  };
}

/* ---- map API schedule slot → weekly DATA.SCHEDULE format ---- */
function mapApiWeekSlot(slot){
  var cat     = slot.category||'piano';
  var catData = DATA.CATS[cat]||Object.values(DATA.CATS)[0]||{};
  var stuArr  = slot.students||[];
  var stuName = slot.is_group && stuArr.length>1
    ? 'กลุ่ม ('+stuArr.length+' คน)' : stuArr.length ? stuArr[0].name : (slot.title||catData.label||cat);
  return {
    _slotId: slot.id,
    _studentDbIds: stuArr.map(function(x){ return x.id; }),
    _teacherDbId: slot.teacher_id||null,
    day: typeof slot.day_of_week==='number' ? slot.day_of_week : 0,
    start: slot.start||'10:00', end: slot.end||'11:00',
    _durationMin: (slot.end_min||0) - (slot.start_min||0),
    cat: cat,
    teacher: slot.teacher_name||'-', student: stuName,
    room: slot.room||catData.room||'-',
  };
}

/* ---- map API homework → DATA.HOMEWORK format ---- */
function mapApiHomework(hw){
  var stu = DATA.STUDENTS.find(function(s){ return s._dbId===hw.student_id; })||{};
  return {
    id:'h'+hw.id, _dbId:hw.id, _studentDbId:hw.student_id,
    student: hw.student_name||stu.name||'-',
    cat: stu.cats&&stu.cats[0]||'piano',
    teacher: stu.teacher||'-',
    title: hw.title||'-',
    detail: hw.detail||'-',
    due: hw.due_date||'',   // '' = no deadline; never invent one
    status: hw.status||'pending',
    notified: !!hw.notified,
    assigned: (hw.created_at||'').slice(0,10),
  };
}

/* ---- map API referral → DATA.REFERRALS format ---- */
function mapApiReferral(r){
  var stu = DATA.STUDENTS.find(function(s){ return s._dbId===r.referrer_student_id; })||{};
  return {
    id:'r'+r.id, _dbId:r.id, _referrerDbId:r.referrer_student_id,
    referrer: r.referrer_name||stu.name||'-',
    friend: r.friend_name||'-',
    phone: r.friend_phone||'-',
    cat: stu.cats&&stu.cats[0]||'piano',
    date: (r.created_at||'').slice(0,10),
    status: r.status==='subscribed'?'joined':r.status||'invited',
    rewarded: r.status==='subscribed',
    referralCode: r.referral_code||stu.referral_code||'',
  };
}

/* ---- Full-screen loader (used during token check + data fetch) ---- */
function AppLoader({ msg }){
  return (
    <div style={{ minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center',
                  background:'var(--surface-2)', flexDirection:'column', gap:14 }}>
      <img src="/assets/logo-icon.svg" width="52" height="52" alt="skooldee"/>
      <div style={{ color:'var(--text-2)', fontSize:14 }}>{msg||'กำลังโหลด…'}</div>
    </div>
  );
}

/* ---- Login screen (+ forgot-password flow) ---- */
function LoginScreen({ onLogin }){
  const [mode,setMode]       = useState('login');   // 'login' | 'forgot' | 'sent'
  const [email,setEmail]     = useState('');
  const [pass,setPass]       = useState('');
  const [forgotEmail,setFE]  = useState('');
  const [busy,setBusy]       = useState(false);
  const [err,setErr]         = useState('');

  const inp = { width:'100%', padding:'10px 14px', borderRadius:10,
                border:'1.5px solid var(--border)', fontSize:14,
                background:'var(--surface)', color:'var(--text)',
                boxSizing:'border-box', outline:'none' };

  const submit = async(e)=>{
    e.preventDefault(); setBusy(true); setErr('');
    try{ await window.API.login(email, pass); onLogin(); }
    catch(ex){ setErr(ex.status===401?'อีเมลหรือรหัสผ่านไม่ถูกต้อง':'เกิดข้อผิดพลาด กรุณาลองใหม่'); setBusy(false); }
  };

  const sendReset = async(e)=>{
    e.preventDefault(); setBusy(true); setErr('');
    try{ await window.API.forgotPassword(forgotEmail); setMode('sent'); }
    catch(ex){ setErr('เกิดข้อผิดพลาด กรุณาลองใหม่'); }
    setBusy(false);
  };

  const Brand = ()=>(
    <div style={{ display:'flex', alignItems:'center', gap:12, marginBottom:28 }}>
      <img src="/assets/logo-icon.svg" width="38" height="38" alt="skooldee"/>
      <div>
        <div style={{ fontWeight:700, fontSize:18, fontFamily:'var(--ff-display)' }}>skooldee</div>
        <div style={{ fontSize:11.5, color:'var(--text-3)' }}>ระบบจัดการโรงเรียนกวดวิชา</div>
      </div>
    </div>
  );

  const card = { background:'var(--surface)', border:'1px solid var(--border)', borderRadius:20,
                 padding:'36px 32px', width:'100%', maxWidth:400, boxShadow:'var(--shadow-lg)' };

  if(mode==='sent') return (
    <div style={{ minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center', background:'var(--surface-2)', padding:20 }}>
      <div style={card}>
        <Brand/>
        <div style={{ textAlign:'center', padding:'8px 0 16px' }}>
          <div style={{ fontSize:40, marginBottom:12 }}>📧</div>
          <div style={{ fontWeight:700, fontSize:17, marginBottom:8 }}>ตรวจสอบอีเมลของคุณ</div>
          <div style={{ color:'var(--text-2)', fontSize:13.5, lineHeight:1.6 }}>
            หากอีเมล <b>{forgotEmail}</b> มีบัญชีในระบบ เราได้ส่งลิงก์รีเซ็ตรหัสผ่านให้แล้ว
          </div>
        </div>
        <button className="btn" style={{ width:'100%', marginTop:16 }} onClick={()=>setMode('login')}>
          กลับหน้าเข้าสู่ระบบ
        </button>
      </div>
    </div>
  );

  if(mode==='forgot') return (
    <div style={{ minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center', background:'var(--surface-2)', padding:20 }}>
      <div style={card}>
        <Brand/>
        <div style={{ fontWeight:700, fontSize:19, marginBottom:5 }}>ลืมรหัสผ่าน?</div>
        <div style={{ color:'var(--text-2)', fontSize:13.5, marginBottom:22 }}>ใส่อีเมลที่ใช้ลงทะเบียน แล้วเราจะส่งลิงก์รีเซ็ตให้</div>
        <form onSubmit={sendReset}>
          <div style={{ marginBottom:16 }}>
            <label style={{ display:'block', fontWeight:600, fontSize:13, marginBottom:6 }}>อีเมล</label>
            <input type="email" required autoFocus value={forgotEmail} onChange={e=>setFE(e.target.value)}
              placeholder="your@school.com" style={inp}/>
          </div>
          {err && <div style={{ background:'var(--danger-soft)', color:'var(--danger)', borderRadius:8, padding:'9px 13px', fontSize:13, marginBottom:12 }}>{err}</div>}
          <button type="submit" disabled={busy} className="btn btn-primary"
            style={{ width:'100%', padding:'11px', fontSize:14.5, fontWeight:700 }}>
            {busy?'กำลังส่ง…':'ส่งลิงก์รีเซ็ตรหัสผ่าน'}
          </button>
        </form>
        <div style={{ textAlign:'center', marginTop:16, fontSize:13 }}>
          <button style={{ border:0, background:'none', color:'var(--primary)', cursor:'pointer', fontWeight:600 }}
            onClick={()=>{ setMode('login'); setErr(''); }}>
            ← กลับหน้าเข้าสู่ระบบ
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div style={{ minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center',
                  background:'var(--surface-2)', padding:20 }}>
      <div style={card}>
        <Brand/>
        <div style={{ fontWeight:700, fontSize:20, marginBottom:6 }}>เข้าสู่ระบบ</div>
        <div style={{ color:'var(--text-2)', fontSize:13.5, marginBottom:22 }}>ใส่อีเมลและรหัสผ่านของบัญชีโรงเรียน</div>
        <form onSubmit={submit}>
          <div style={{ marginBottom:14 }}>
            <label style={{ display:'block', fontWeight:600, fontSize:13, marginBottom:6 }}>อีเมล</label>
            <input type="email" required value={email} onChange={e=>setEmail(e.target.value)}
              placeholder="your@school.com" autoComplete="email" style={inp}/>
          </div>
          <div style={{ marginBottom:18 }}>
            <div style={{ display:'flex', justifyContent:'space-between', marginBottom:6 }}>
              <label style={{ fontWeight:600, fontSize:13 }}>รหัสผ่าน</label>
              <button type="button" onClick={()=>{ setMode('forgot'); setFE(email); setErr(''); }}
                style={{ border:0, background:'none', fontSize:12, color:'var(--primary)', cursor:'pointer', padding:0 }}>
                ลืมรหัสผ่าน?
              </button>
            </div>
            <input type="password" required value={pass} onChange={e=>setPass(e.target.value)}
              placeholder="••••••••" autoComplete="current-password" style={inp}/>
          </div>
          {err && <div style={{ background:'var(--danger-soft)', color:'var(--danger)', borderRadius:8,
                                padding:'9px 13px', fontSize:13, marginBottom:14 }}>{err}</div>}
          <button type="submit" disabled={busy} className="btn btn-primary"
            style={{ width:'100%', padding:'12px', fontSize:15, fontWeight:700 }}>
            {busy?'กำลังเข้าสู่ระบบ…':'เข้าสู่ระบบ'}
          </button>
        </form>
        <div style={{ textAlign:'center', marginTop:18, fontSize:13, color:'var(--text-2)' }}>
          ยังไม่มีบัญชี?{' '}
          <a href="signup.html" style={{ color:'var(--primary)', fontWeight:600 }}>สมัครใช้งานฟรี</a>
          {' · '}
          <a href="demo.html" style={{ color:'var(--text-3)' }}>ดูตัวอย่าง</a>
        </div>
      </div>
    </div>
  );
}

/* ---- AuthRoot — manages login → data hydration → renders App ---- */
function AuthRoot(){
  // phase: 'check' | 'login' | 'reset' | 'loading' | 'ready' | 'error'
  const [resetToken] = useState(()=> new URLSearchParams(window.location.search).get('reset')||'');
  const [phase,setPhase] = useState(()=>{
    if(new URLSearchParams(window.location.search).get('reset')) return 'reset';
    return window.API.getToken() ? 'check' : 'login';
  });
  const [msg,setMsg]     = useState('กำลังตรวจสอบบัญชี…');

  // On first mount, verify stored token
  React.useEffect(()=>{ if(phase==='check') verify(); },[]);

  async function verify(){
    try{
      setMsg('กำลังตรวจสอบบัญชี…');
      const { user, school } = await window.API.me();
      await hydrate(school, user);
    } catch(ex){
      setPhase(ex.status===401 ? 'login' : 'error');
    }
  }

  async function hydrate(school, user){
    setPhase('loading'); setMsg('กำลังโหลดข้อมูล…');
    try{
      /* -- load all data in parallel -- */
      // "Today" = the Asia/Bangkok calendar day, and its weekday derived FROM that same
      // date — deriving the weekday from local time while stamping the date in UTC let the
      // two disagree (today's classes saved under yesterday's date before 07:00 Bangkok).
      const todayStr = DATA.bkkDate();
      const dow = DATA.dowOfISO(todayStr); // Mon=0..Sun=6
      const [students, dashboard, todaySlots, invoices, teachers, revenueHistory, homeworkRows, referralRows, weekSlots, packagesData, exceptionRows, eventRows] = await Promise.all([
        window.API.students(),
        window.API.dashboard(),
        window.API.req('/api/schedule?day='+dow),
        window.API.invoices().catch(()=>[]),   // finance is role-gated → teachers get [] instead of failing hydrate
        window.API.teachers().catch(()=>[]),
        window.API.revenue(7).catch(()=>null),
        window.API.homework().catch(()=>[]),
        window.API.referrals().catch(()=>[]),
        window.API.schedule().catch(()=>[]),   // full weekly schedule
        window.API.packages().catch(()=>[]),   // course packages
        // guard against a stale cached api.js that predates this function
        (window.API.scheduleExceptions ? window.API.scheduleExceptions() : Promise.resolve([])).catch(()=>[]),
        (window.API.calendarEvents ? window.API.calendarEvents() : Promise.resolve([])).catch(()=>[]),
      ]);

      // pending enrollment requests — owner/admin only; silently ignored for other roles
      const canManage = ['owner','admin'].includes((user&&user.role)||'');
      DATA.ENROLLMENTS = canManage
        ? await window.API.enrollments('pending').catch(()=>[])
        : [];
      // pending teacher-leave requests — owner/admin only (drives the Teachers-page badge)
      DATA.LEAVES_PENDING = canManage && window.API.leaves
        ? await window.API.leaves('pending').catch(()=>[])
        : [];
      // pending parent makeup requests — owner/admin only (drives the Schedule-page badge)
      DATA.MAKEUPS_PENDING = canManage && window.API.makeupRequests
        ? await window.API.makeupRequests('pending').catch(()=>[])
        : [];

      /* -- store raw school & user for Settings screen -- */
      DATA._schoolRaw = { ...school };
      DATA._userRaw   = { ...user };
      // plan entitlements resolved server-side (plans.js). null ⇒ older backend ⇒ treat as full access.
      DATA._features   = (school.features && typeof school.features==='object') ? school.features : null;
      DATA._planLabel  = school.plan_label || null;
      DATA._studentCap = (school.student_cap!=null) ? school.student_cap : null;
      DATA._isPlatformAdmin = !!(user && user.is_platform_admin);
      // effective access control (resolved server-side): { scope, pages:{ pageId: none|view|manage } }
      DATA._perms = (user && user.permissions && typeof user.permissions==='object')
        ? user.permissions
        : { scope:'all', pages:{} }; // fallback: full access (owner) until /me provides perms
      DATA.NAME_DISPLAY = ['nick','both'].includes(school.name_display) ? school.name_display : 'full';
      // development-assessment rubric + parent-visibility toggle
      try{ DATA.ASSESS_CRITERIA = school.assessment_criteria_json
            ? (typeof school.assessment_criteria_json==='string' ? JSON.parse(school.assessment_criteria_json) : school.assessment_criteria_json)
            : {}; }catch(e){ DATA.ASSESS_CRITERIA = {}; }
      DATA.SHOW_ASSESS_PARENTS = !!school.show_assessments_to_parents;
      DATA.SHOW_COURSE_NO_PARENTS = !!school.show_course_no_to_parents;
      DATA.COURSE_EXPIRY_ENABLED = !!school.course_expiry_enabled;
      DATA.PAYMENT_QR_IMAGE = school.payment_qr_image || null;
      DATA.SCHOOL_LOGO = school.logo_image || null;
      // business hours → drive the schedule grid + time pickers
      if(school.hours_start!=null && school.hours_end!=null && school.hours_end>school.hours_start){
        DATA.DAY_START = school.hours_start;
        DATA.DAY_END   = school.hours_end;
        const _st=[]; for(let m=DATA.DAY_START; m<=DATA.DAY_END; m+=30){ _st.push(String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')); }
        DATA.SLOT_TIMES = _st;
      }

      /* -- override DATA.CATS from school's custom categories (if set) -- */
      if(school.categories_json){
        try{
          const raw = typeof school.categories_json==='string'
            ? JSON.parse(school.categories_json) : school.categories_json;
          if(Array.isArray(raw) && raw.length){
            const built = {};
            raw.forEach(function(c){
              built[c.key] = { key:c.key, label:c.label, color:c.color,
                soft: c.color+'22', icon:c.icon||'📚', room:c.room||(c.label+'ห้อง') };
            });
            DATA.CATS = built;
          }
        }catch(e){}
      }

      /* -- wire saveCategories → PATCH /api/schools -- */
      DATA.saveCategories = async function(catsArray){
        const updated = await window.API.updateSchool({ categories_json: catsArray });
        if(updated.categories_json){
          try{
            const raw = typeof updated.categories_json==='string'
              ? JSON.parse(updated.categories_json) : updated.categories_json;
            const built = {};
            raw.forEach(function(c){
              built[c.key] = { key:c.key, label:c.label, color:c.color,
                soft:c.color+'22', icon:c.icon||'📚', room:c.room||(c.label+'ห้อง') };
            });
            DATA.CATS = built;
          }catch(e){}
        }
        bumpData();
      };

      /* -- override DATA.SCHOOL -- */
      DATA.SCHOOL = {
        name: school.name,
        sub: skdSchoolTypeLabel(school.category),
        mark: skdSchoolMark(school.name),
        owner: user.name||user.email,
        ownerRole: ({owner:'เจ้าของ',admin:'ผู้ดูแล',teacher:'ครูผู้สอน',finance:'การเงิน'})[user.role]||'ผู้ใช้งาน',
      };

      /* -- override DATA.STUDENTS -- */
      DATA.STUDENTS = students.map(mapStudent);
      DATA.reloadStudents = async function(){
        const fresh = await window.API.students();
        DATA.STUDENTS = fresh.map(mapStudent);
        bumpData();
      };

      /* -- override DATA.TEACHERS (always in live mode, empty array for new schools) -- */
      DATA.TEACHERS = (Array.isArray(teachers)?teachers:[]).map(t=>({
        id:t.id, _dbId:t.id, nick:t.name, name:t.name,
        cats:(function(){ try{ if(t.categories_json){ var a=JSON.parse(t.categories_json); if(Array.isArray(a)&&a.length) return a; } }catch(e){} return t.category?[t.category]:[]; })(),
        rate:t.hourly_rate||0, hours:0,
        phone:t.phone||'-', color:'#009488',
        students:DATA.STUDENTS.filter(s=>s.teacher===t.name).length,
      }));

      /* -- override DATA.TODAY with today's real schedule -- */
      const thaiDayName = ['อาทิตย์','จันทร์','อังคาร','พุธ','พฤหัสบดี','ศุกร์','เสาร์'];
      const thaiMon     = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
      const [_ty,_tm,_td] = todayStr.split('-').map(Number);
      const _todayLocal = new Date(_ty, _tm-1, _td);   // the BKK day, as a local-midnight Date
      DATA.TODAY_KEY   = todayStr;
      DATA.NOW_KEY     = todayStr;   // drives isOverdue — demo mode keeps its frozen date
      DATA.TODAY_LABEL = `${thaiDayName[_todayLocal.getDay()]} ${_td} ${thaiMon[_tm-1]} ${_ty+543}`;
      DATA.TODAY = (Array.isArray(todaySlots) ? todaySlots : []).map(mapApiSlot);

      /* -- store day-of-week (Mon=0) and week start date for Schedule screen -- */
      DATA._todayDow = dow;
      const _wkStart = new Date(_todayLocal); _wkStart.setDate(_todayLocal.getDate() - dow); _wkStart.setHours(0,0,0,0);
      DATA._weekStart = _wkStart;

      /* -- override DATA.SCHEDULE with full weekly schedule from API -- */
      DATA.SCHEDULE = (Array.isArray(weekSlots)?weekSlots:[]).map(mapApiWeekSlot);

      /* -- date-specific schedule exceptions (cancel / makeup) -- */
      const _hhmm = (m)=> m==null ? null : String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
      const mapExc = (e)=>({
        id:e.id, _dbId:e.id, slot_id:e.slot_id, date:e.date, type:e.type,
        student_id:e.student_id, teacher_id:e.teacher_id, cat:e.category,
        start_min:e.start_min, end_min:e.end_min,
        start: e.start!=null?e.start:_hhmm(e.start_min), end: e.end!=null?e.end:_hhmm(e.end_min),
        note:e.note,
        student: e.student_nick||e.student_name||(DATA.STUDENTS.find(s=>s._dbId===e.student_id)||{}).name||'-',
        teacher: e.teacher_name||(DATA.TEACHERS.find(t=>t._dbId===e.teacher_id)||{}).nick||'-',
      });
      DATA.EXCEPTIONS = (Array.isArray(exceptionRows)?exceptionRows:[]).map(mapExc);
      DATA.addException = async function(payload){
        const e = await window.API.addException(payload);
        DATA.EXCEPTIONS.push(mapExc(e));
        bumpData(); return e;
      };
      DATA.deleteException = async function(id){
        const ex = DATA.EXCEPTIONS.find(x=>x._dbId===id||x.id===id);
        if(ex&&ex._dbId) await window.API.deleteException(ex._dbId);
        DATA.EXCEPTIONS = DATA.EXCEPTIONS.filter(x=>x!==ex);
        bumpData();
      };
      // re-pull all exceptions (e.g. after an approved leave cancels several classes server-side)
      DATA.reloadExceptions = async function(){
        if(!window.API.scheduleExceptions) return;
        const fresh = await window.API.scheduleExceptions();
        DATA.EXCEPTIONS = (Array.isArray(fresh)?fresh:[]).map(mapExc);
        bumpData();
      };

      /* -- school-wide calendar events & holidays -- */
      const mapEvent = (e)=>({ id:e.id, _dbId:e.id, type:e.type, title:e.title, date:e.date, end_date:e.end_date||null, note:e.note||null });
      DATA.EVENTS = (Array.isArray(eventRows)?eventRows:[]).map(mapEvent);
      DATA.addEvent = async function(payload){
        const e = await window.API.addEvent(payload);
        DATA.EVENTS.push(mapEvent(e));
        bumpData(); return e;
      };
      DATA.deleteEvent = async function(id){
        const ev = DATA.EVENTS.find(x=>x._dbId===id||x.id===id);
        if(ev&&ev._dbId) await window.API.deleteEvent(ev._dbId);
        DATA.EVENTS = DATA.EVENTS.filter(x=>x!==ev);
        bumpData();
      };

      /* -- calculate teacher hours from weekly schedule (4 weeks/month estimate) -- */
      const WEEKS_PER_MONTH = 4;
      DATA.TEACHERS.forEach(function(t){
        var tSlots = DATA.SCHEDULE.filter(function(s){ return s.teacher===t.name||s.teacher===t.nick; });
        var weeklyMin = tSlots.reduce(function(sum,s){ return sum+(s._durationMin||0); }, 0);
        t.hours = parseFloat((weeklyMin * WEEKS_PER_MONTH / 60).toFixed(1));
      });

      /* -- override DATA.PACKAGES with real packages from API -- */
      DATA.PACKAGES = (Array.isArray(packagesData)?packagesData:[]).map(function(p){
        return {
          _dbId: p.id, id: 'pkg'+p.id,
          name: p.name||('คอร์ส '+p.sessions+' ครั้ง'),
          sessions: p.sessions||10,
          duration_min: p.duration_min||60,
          dur: p.duration_min||60,
          price: p.price||0,
          is_default: !!p.is_default,
          sort: p.sort||0,
          valid_days: p.valid_days||null,
        };
      });

      /* -- override DATA.INVOICES with real invoices -- */
      DATA.INVOICES = (Array.isArray(invoices)?invoices:[]).map(inv=>({
        id: 'INV-'+String(inv.id).padStart(4,'0'),
        _dbId: inv.id,
        _studentDbId: inv.student_id||null,
        _packageDbId: inv.package_id||null,
        student: inv.student_name||'-',
        course: inv.package_name||inv.note||'คอร์สเรียน',
        amount: inv.amount,
        subtotal: inv.subtotal!=null?inv.subtotal:inv.amount,
        discount_type: inv.discount_type||null,
        discount_value: inv.discount_value||0,
        payment_method: inv.payment_method||'transfer',
        has_slip: !!inv.has_slip,
        date: (inv.issued_at||'').slice(0,10),
        paid_at: (inv.paid_at||'').slice(0,10)||null,
        category: inv.category||null,
        method: { transfer:'โอนเงิน', cash:'เงินสด', qr:'QR Code', card:'บัตรเครดิต' }[inv.payment_method]||inv.payment_method||'-',
        status: inv.status==='paid'?'paid' : inv.status==='unpaid'?'pending' : inv.status,
      }));

      /* -- override DATA.HOMEWORK with real homework from API -- */
      DATA.HOMEWORK = (Array.isArray(homeworkRows)?homeworkRows:[]).map(mapApiHomework);

      /* -- override DATA.REFERRALS with real referrals from API -- */
      DATA.REFERRALS = (Array.isArray(referralRows)?referralRows:[]).map(mapApiReferral);

      /* -- update revenue history (7-month bar chart) -- */
      if(DATA.can && !DATA.can('finance','view')){
        // no money access (a teacher, by default): the server withholds revenue, so never
        // fall back to the demo figures below — those would show as fake school income
        DATA.REVENUE = [];
      } else if(Array.isArray(revenueHistory) && revenueHistory.length){
        DATA.REVENUE = revenueHistory.map(r=>({ m:r.label, v:r.revenue }));
      } else if(dashboard.kpis && dashboard.kpis.revenue_month!=null){
        DATA.REVENUE[DATA.REVENUE.length-1].v = dashboard.kpis.revenue_month;
        DATA.REVENUE[DATA.REVENUE.length-1].m = thaiMon[_tm-1];
      }

      /* -- wire updateStudent → API -- */
      DATA.updateStudent = async function(id, patch){
        const s = DATA.STUDENTS.find(x=>x.id===id); if(!s) return;
        Object.assign(s, patch);
        if('categories' in patch){ s.cats = patch.categories.slice(); s.category = patch.categories[0]||null; }
        const ap = {};
        if('remaining' in patch) ap.sessions_remaining = patch.remaining;
        if('status'    in patch) ap.status    = patch.status;
        if('balance'   in patch) ap.balance_due = patch.balance;
        if('points'    in patch) ap.points    = patch.points;
        if('age'       in patch) ap.age       = patch.age;
        if('birthday'  in patch) ap.birthday  = patch.birthday;
        if('phone'     in patch) ap.parent_phone = patch.phone;
        if('guardian'  in patch) ap.parent_name  = patch.guardian==='-'?null:patch.guardian;
        if('pkg'       in patch) ap.sessions_total = patch.pkg;
        if('categories' in patch) ap.categories = patch.categories;
        if('name'      in patch) ap.name      = patch.name;
        if('nickname'  in patch) ap.nickname  = patch.nickname;
        if('goal'      in patch) ap.goal      = patch.goal;
        if('email'     in patch) ap.email     = patch.email;
        if('recipient' in patch) ap.recipient_type = patch.recipient;
        if('honorific' in patch) ap.honorific = patch.honorific==='auto' ? null : patch.honorific;
        if('billing_enabled'        in patch) ap.billing_enabled        = patch.billing_enabled ? 1 : 0;
        if('billing_package_id'     in patch) ap.billing_package_id     = patch.billing_package_id || null;
        if('billing_category'       in patch) ap.billing_category       = patch.billing_category || null;
        if('billing_discount_type'  in patch) ap.billing_discount_type  = patch.billing_discount_type || null;
        if('billing_discount_value' in patch) ap.billing_discount_value = patch.billing_discount_value || 0;
        if('packages'  in patch){ ap.packages = patch.packages;
          s.packages = patch.packages.slice();
          s.remaining = patch.packages.reduce((a,p)=>a+(Number(p.sessions_remaining)||0),0);
          s.pkg = patch.packages.reduce((a,p)=>a+(Number(p.sessions_total)||0),0);
        }
        if(Object.keys(ap).length) window.API.patchStudent(s._dbId, ap).catch(console.warn);
        bumpData();
      };

      /* -- wire addStudent → API -- */
      DATA.addStudent = async function(payload){
        const newS = await window.API.createStudent(payload);
        DATA.STUDENTS.push(mapStudent(newS));
        bumpData();
        return newS;
      };

      /* -- wire importStudents → POST /api/students/bulk -- */
      DATA.importStudents = async function(rows){
        const res = await window.API.bulkStudents({ students: rows });
        (res.students||[]).forEach(s=>DATA.STUDENTS.push(mapStudent(s)));
        bumpData();
        return res.created||0;
      };

      /* -- wire deleteStudent → DELETE /api/students/:id -- */
      DATA.deleteStudent = async function(id){
        const stu = DATA.STUDENTS.find(function(x){ return x.id===id; });
        if(!stu) return;
        await window.API.deleteStudent(stu._dbId);
        DATA.STUDENTS = DATA.STUDENTS.filter(function(x){ return x.id!==id; });
        bumpData();
      };

      /* -- wire givePoints → POST /api/points (manual reward / deduct) -- */
      DATA.givePoints = async function(id, delta, reason){
        const stu = DATA.STUDENTS.find(function(x){ return x.id===id; });
        if(!stu) return;
        const updated = await window.API.givePoints({ student_id: stu._dbId, delta: delta, reason: reason });
        stu.points = updated.points;            // server is source of truth (floored at 0, clamped)
        bumpData();
        return updated;
      };

      /* -- development assessments (skill scores) → /api/assessments. all keyed by
            the student's FRONTEND id; we resolve _dbId here so the UI stays uniform -- */
      DATA.listAssessments = function(studentId){
        const stu = DATA.STUDENTS.find(function(x){ return x.id===studentId; });
        return stu && stu._dbId ? window.API.assessments(stu._dbId) : Promise.resolve([]);
      };
      DATA.addAssessment = async function(studentId, payload){
        const stu = DATA.STUDENTS.find(function(x){ return x.id===studentId; });
        if(!stu) return;
        return window.API.addAssessment({ student_id: stu._dbId, ...payload });
      };
      DATA.deleteAssessment = function(_studentId, id){ return window.API.deleteAssessment(id); };

      /* -- staff (teacher) evaluations → /api/staff-evaluations. templates are school-wide;
            evaluation records are keyed by the teacher's FRONTEND id, resolved to _dbId here -- */
      DATA.evalTemplates = function(){ return window.API.evalTemplates(); };
      DATA.addEvalTemplate = function(payload){ return window.API.addEvalTemplate(payload); };
      DATA.patchEvalTemplate = function(id, payload){ return window.API.patchEvalTemplate(id, payload); };
      DATA.deleteEvalTemplate = function(id){ return window.API.deleteEvalTemplate(id); };
      DATA.listEvaluations = function(teacherId){
        const t = DATA.TEACHERS.find(function(x){ return x.id===teacherId; });
        return t && t._dbId ? window.API.staffEvaluations(t._dbId) : Promise.resolve([]);
      };
      DATA.submitEvaluation = function(teacherId, templateId, payload){
        const t = DATA.TEACHERS.find(function(x){ return x.id===teacherId; });
        if(!t) return Promise.resolve(null);
        return window.API.submitEvaluation(templateId, { teacher_id: t._dbId, ...payload });
      };
      DATA.deleteEvaluation = function(_teacherId, id){ return window.API.deleteEvaluation(id); };
      /* -- save rubric / parent-visibility via PATCH /api/schools -- */
      DATA.saveCriteria = async function(critObj){
        await DATA.updateSchool({ assessment_criteria_json: critObj });
        DATA.ASSESS_CRITERIA = critObj || {};
        bumpData();
      };
      DATA.setShowAssessParents = async function(on){
        await DATA.updateSchool({ show_assessments_to_parents: !!on });
        DATA.SHOW_ASSESS_PARENTS = !!on;
        bumpData();
      };
      DATA.setShowCourseNoParents = async function(on){
        await DATA.updateSchool({ show_course_no_to_parents: !!on });
        DATA.SHOW_COURSE_NO_PARENTS = !!on;
        bumpData();
      };
      DATA.setCourseExpiryEnabled = async function(on){
        await DATA.updateSchool({ course_expiry_enabled: !!on });
        DATA.COURSE_EXPIRY_ENABLED = !!on;
        bumpData();
      };

      /* -- wire attendance → API (fire-and-forget, localStorage still works as cache) -- */
      DATA._isLiveMode = true;
      DATA._todayStr   = todayStr;

      /* -- wire refreshToday: re-fetch today's schedule -- */
      DATA.refreshToday = async function(){
        const d2 = (new Date().getDay()+6)%7;
        const slots = await window.API.req('/api/schedule?day='+d2);
        DATA.TODAY = (Array.isArray(slots)?slots:[]).map(mapApiSlot);
        bumpData();
      };

      /* -- wire deleteScheduleSlot → DELETE /api/schedule/:id -- */
      DATA.deleteScheduleSlot = async function(slotId){
        await window.API.req('/api/schedule/'+slotId, {method:'DELETE'});
        DATA.SCHEDULE = DATA.SCHEDULE.filter(function(s){ return s._slotId!==slotId; });
        DATA.TODAY    = DATA.TODAY.filter(function(s){ return s._slotId!==slotId; });
        bumpData();
      };

      /* -- wire updateScheduleSlot → PATCH /api/schedule/:id (drag-to-reschedule, permanent) -- */
      DATA.updateScheduleSlot = async function(slotId, patch){
        const updated = await window.API.req('/api/schedule/'+slotId, {method:'PATCH', body:JSON.stringify(patch)});
        const mapped = mapApiWeekSlot(updated);
        DATA.SCHEDULE = DATA.SCHEDULE.map(function(s){ return s._slotId===slotId ? mapped : s; });
        const todayDow = (new Date().getDay()+6)%7;
        if(mapped.day===todayDow || patch.day_of_week===todayDow) await DATA.refreshToday();
        else bumpData();
        return updated;
      };

      /* -- wire addScheduleSlot → POST /api/schedule -- */
      DATA.addScheduleSlot = async function(payload){
        const newSlot = await window.API.req('/api/schedule',{method:'POST',body:JSON.stringify(payload)});
        // push into weekly schedule immediately
        DATA.SCHEDULE.push(mapApiWeekSlot(newSlot));
        const todayDow = (new Date().getDay()+6)%7;
        if(payload.day_of_week===todayDow) await DATA.refreshToday();
        else bumpData();
        return newSlot;
      };

      /* -- wire addTeacher / patchTeacher / deleteTeacher -- */
      DATA.addTeacher = async function(payload){
        const t = await window.API.addTeacher(payload);
        DATA.TEACHERS.push({ id:t.id, _dbId:t.id, nick:t.name, name:t.name,
          cats:(function(){ try{ if(t.categories_json){ var a=JSON.parse(t.categories_json); if(Array.isArray(a)&&a.length) return a; } }catch(e){} return t.category?[t.category]:[]; })(),
          rate:t.hourly_rate||0, hours:0,
          phone:t.phone||'-', color:'#009488', students:0 });
        bumpData(); return t;
      };
      DATA.patchTeacher = async function(dbId, apiPatch, localPatch){
        await window.API.patchTeacher(dbId, apiPatch);
        const t = DATA.TEACHERS.find(x=>x._dbId===dbId||x.id===dbId);
        if(t) Object.assign(t, localPatch||{});
        bumpData();
      };
      DATA.deleteTeacher = async function(dbId){
        await window.API.deleteTeacher(dbId);
        DATA.TEACHERS = DATA.TEACHERS.filter(x=>x._dbId!==dbId&&x.id!==dbId);
        bumpData();
      };

      /* -- wire createInvoice → POST /api/finance/invoices -- */
      DATA.createInvoice = async function(payload){
        const inv = await window.API.createInvoice(payload);
        DATA.INVOICES.unshift({
          id:'INV-'+String(inv.id).padStart(4,'0'), _dbId:inv.id,
          _studentDbId: payload.student_id||null,
          _packageDbId: payload.package_id||null,
          student:payload._studentName||'-',
          course:payload.note||'คอร์สเรียน',
          amount:inv.amount,
          subtotal:inv.subtotal!=null?inv.subtotal:inv.amount,
          discount_type:inv.discount_type||null,
          discount_value:inv.discount_value||0,
          payment_method:inv.payment_method||payload.payment_method||'transfer',
          date:DATA.bkkDate(),
          method:{ transfer:'โอนเงิน', cash:'เงินสด', qr:'QR Code', card:'บัตรเครดิต' }[inv.payment_method||payload.payment_method]||'-',
          status:'pending',
        });
        bumpData();
        return inv;
      };

      /* -- wire deleteInvoice → DELETE /api/finance/invoices/:id -- */
      // returns how many sessions the server took back (deleting a paid bill reverses its
      // renewal), so the caller can say so instead of leaving a silent free course
      DATA.deleteInvoice = async function(localInv){
        let res = null;
        if(localInv._dbId) res = await window.API.deleteInvoice(localInv._dbId);
        DATA.INVOICES = DATA.INVOICES.filter(x=>x!==localInv && x._dbId!==localInv._dbId);
        if(DATA.reloadStudents) DATA.reloadStudents().catch(()=>{});
        bumpData();
        return res;
      };

      /* -- wire unpayInvoice → POST /api/finance/invoices/:id/unpay -- */
      DATA.unpayInvoice = async function(localInv){
        const res = await window.API.unpayInvoice(localInv._dbId);
        const row = DATA.INVOICES.find(x=>x._dbId===localInv._dbId);
        if(row){ row.status='pending'; row.paid_at=null; }
        if(DATA.reloadStudents) DATA.reloadStudents().catch(()=>{});
        bumpData();
        return res;
      };

      /* -- wire updateInvoice → PATCH /api/finance/invoices/:id -- */
      DATA.updateInvoice = async function(localInv, payload){
        const inv = await window.API.patchInvoice(localInv._dbId, payload);
        const row = DATA.INVOICES.find(x=>x._dbId===localInv._dbId);
        if(row){
          Object.assign(row, {
            _studentDbId: inv.student_id||row._studentDbId,
            _packageDbId: inv.package_id||null,
            student: payload._studentName||row.student,
            course: inv.note||row.course,
            amount: inv.amount,
            subtotal: inv.subtotal!=null?inv.subtotal:inv.amount,
            discount_type: inv.discount_type||null,
            discount_value: inv.discount_value||0,
            payment_method: inv.payment_method||row.payment_method,
            method:{ transfer:'โอนเงิน', cash:'เงินสด', qr:'QR Code', card:'บัตรเครดิต' }[inv.payment_method]||inv.payment_method||'-',
          });
        }
        bumpData();
        return inv;
      };

      /* -- wire addHomework / updateHomework → /api/homework -- */
      DATA.addHomework = async function(payload){
        // Optimistic insert so the UI updates before API responds
        const tempId = 'h'+Date.now();
        const temp = {
          id:tempId, _dbId:null, _studentDbId:payload._studentDbId,
          student:payload.student||'-', cat:payload.cat||'piano',
          teacher:payload.teacher||'-', title:payload.title||'-',
          detail:payload.detail||'-', due:payload.due||'',
          status:'pending', notified:payload.notified||false,
          assigned:DATA.bkkDate(),
        };
        DATA.HOMEWORK.unshift(temp);
        try{
          const hw = await window.API.addHomework({
            student_id: payload._studentDbId,
            title: payload.title,
            detail: payload.detail && payload.detail!=='-' ? payload.detail : null,
            due_date: payload.due||null,
            notify: payload.notified||false,
          });
          const idx = DATA.HOMEWORK.findIndex(x=>x.id===tempId);
          if(idx>=0) DATA.HOMEWORK[idx] = mapApiHomework({...hw, student_name:payload.student});
          bumpData();
          return hw;   // carries `line` = { sent, reason } when a notify was requested
        }catch(ex){
          DATA.HOMEWORK = DATA.HOMEWORK.filter(x=>x.id!==tempId);
          bumpData(); console.error('[addHomework]', ex);
          // rethrow: the optimistic row is gone, so the caller must be able to say the
          // assignment failed rather than showing a success toast over nothing
          throw ex;
        }
      };

      // Optimistic, but it waits for the server and rolls back if the write is rejected —
      // fire-and-forget left the screen showing "ส่งแล้ว" while the database still said
      // pending, and the next reload silently undid what the teacher thought they'd saved.
      DATA.updateHomework = async function(id, patch){
        const hw = DATA.HOMEWORK.find(x=>x.id===id); if(!hw) return;
        const before = {};
        Object.keys(patch).forEach(k=>{ before[k] = hw[k]; });
        Object.assign(hw, patch);
        if(!hw._dbId) return;
        const ap = {};
        if('status' in patch) ap.status = patch.status;
        if('notified' in patch) ap.notified = patch.notified ? 1 : 0;
        if(!Object.keys(ap).length) return;
        try{
          await window.API.patchHomework(hw._dbId, ap);
        }catch(ex){
          Object.assign(hw, before);   // put the row back the way the server still has it
          bumpData();
          console.error('[updateHomework]', ex);
          throw ex;
        }
      };

      DATA.deleteHomework = async function(id){
        const hw = DATA.HOMEWORK.find(x=>x.id===id); if(!hw) return;
        DATA.HOMEWORK = DATA.HOMEWORK.filter(x=>x.id!==id);
        bumpData();
        if(hw._dbId) window.API.deleteHomework(hw._dbId).catch(console.warn);
      };

      /* -- wire addReferral / setReferralStatus → /api/referrals -- */
      DATA.addReferral = async function(payload){
        const tempId = 'r'+Date.now();
        const temp = {
          id:tempId, _dbId:null, _referrerDbId:payload._referrerDbId,
          referrer:payload.referrer||'-', friend:payload.friend||'-',
          phone:payload.phone||'-', cat:payload.cat||'piano',
          date:DATA.bkkDate(),
          status:'invited', rewarded:false,
        };
        DATA.REFERRALS.unshift(temp);
        try{
          const r = await window.API.addReferral({
            referrer_student_id: payload._referrerDbId,
            friend_name: payload.friend,
            friend_phone: payload.phone||null,
          });
          const idx = DATA.REFERRALS.findIndex(x=>x.id===tempId);
          if(idx>=0) DATA.REFERRALS[idx] = mapApiReferral({...r, referrer_name:payload.referrer});
          bumpData();
        }catch(ex){
          DATA.REFERRALS = DATA.REFERRALS.filter(x=>x.id!==tempId);
          bumpData(); console.error('[addReferral]', ex);
        }
      };

      DATA.setReferralStatus = function(id, nextStatus){
        const ref = DATA.REFERRALS.find(x=>x.id===id); if(!ref) return;
        ref.status = nextStatus;
        if(nextStatus==='joined'){
          ref.rewarded = true;
          const stu = DATA.STUDENTS.find(s=>s.name===ref.referrer);
          if(stu) stu.points = (stu.points||0) + DATA.REF_REWARD;
        }
        if(ref._dbId){
          const apiStatus = nextStatus==='joined' ? 'subscribed' : nextStatus;
          window.API.patchReferral(ref._dbId, {status:apiStatus}).catch(console.warn);
        }
      };

      /* -- wire package CRUD → /api/packages -- */
      DATA.addPackage = async function(payload){
        const p = await window.API.addPackage(payload);
        DATA.PACKAGES.push({
          _dbId:p.id, id:'pkg'+p.id,
          name:p.name||('คอร์ส '+p.sessions+' ครั้ง'),
          sessions:p.sessions||10, duration_min:p.duration_min||60,
          dur:p.duration_min||60, price:p.price||0,
          is_default:!!p.is_default, sort:p.sort||0, valid_days:p.valid_days||null,
        });
        bumpData();
      };
      DATA.updatePackage = async function(dbId, patch){
        const updated = await window.API.patchPackage(dbId, patch);
        const p = DATA.PACKAGES.find(function(x){ return x._dbId===dbId; });
        if(p) Object.assign(p, {
          price: updated.price!=null ? updated.price : (patch.price||p.price),
          name:  updated.name  ||patch.name  ||p.name,
          valid_days: updated.valid_days!==undefined ? updated.valid_days : (patch.valid_days!==undefined ? patch.valid_days : p.valid_days),
        });
        bumpData();
      };
      DATA.deletePackage = async function(dbId){
        await window.API.deletePackage(dbId);
        DATA.PACKAGES = DATA.PACKAGES.filter(function(x){ return x._dbId!==dbId; });
        bumpData();
      };

      /* -- wire updateSchool → PATCH /api/schools -- */
      DATA.updateSchool = async function(patch){
        const updated = await window.API.updateSchool(patch);
        DATA._schoolRaw = { ...DATA._schoolRaw, ...updated };
        if(updated.name){
          DATA.SCHOOL.name = updated.name;
          DATA.SCHOOL.mark = skdSchoolMark(updated.name);
        }
        if(updated.category!==undefined)
          DATA.SCHOOL.sub = skdSchoolTypeLabel(updated.category);
        if(updated.near_limit_threshold)
          DATA.setNearLimit(updated.near_limit_threshold);
        bumpData();
        return updated;
      };

      /* -- wire updateProfile → PATCH /api/auth/profile -- */
      DATA.updateProfile = async function(patch){
        await window.API.updateProfile(patch);
        if(patch.name){
          DATA._userRaw.name = patch.name;
          DATA.SCHOOL.owner = patch.name;
        }
        if('phone' in patch) DATA._userRaw.phone = patch.phone || null;
        bumpData();
      };

      // NOTE: DATA.saveAttendance stays the plain localStorage writer. It used to be
      // wrapped here to re-POST the whole day's map on every save, indexing DATA.TODAY
      // with keys that actually index the check-in page's OWN list (recurring classes
      // minus today's cancellations, plus make-ups). Any cancellation today shifted that
      // list, so the re-POST marked a DIFFERENT student present and deducted their
      // session. It also dropped exception_id/category, mis-attributing make-ups and
      // multi-subject packages. The Attendance screen already POSTs each mark itself
      // (with slot_id/exception_id/category), so the wrapper was redundant as well.

      /* -- sync near-limit threshold -- */
      if(school.near_limit_threshold) DATA.setNearLimit(school.near_limit_threshold);

      bumpData();
      setPhase('ready');
    } catch(ex){
      console.error('hydrate error', ex);
      setPhase('error');
    }
  }

  if(phase==='reset')                      return <ResetPasswordScreen token={resetToken} onDone={()=>{ window.history.replaceState({},'',window.location.pathname); setPhase('login'); }}/>;
  if(phase==='login')                      return <LoginScreen onLogin={verify}/>;
  if(phase==='check'||phase==='loading')   return <AppLoader msg={msg}/>;
  if(phase==='error')  return (
    <div style={{ minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center',
                  flexDirection:'column', gap:16, background:'var(--surface-2)' }}>
      <div style={{ color:'var(--text-2)', fontSize:14 }}>เกิดข้อผิดพลาด กรุณาลองใหม่</div>
      <button className="btn" onClick={()=>{ window.API.clearToken(); setPhase('login'); }}>กลับหน้าเข้าสู่ระบบ</button>
    </div>
  );
  return <App liveLogout={()=>window.API.logout()}/>;
}

/* ============ App shell & routing ============ */
// NAV labels are stored as Thai keys; the sidebar/mobile nav call t() at render
// time so they switch language live (see App render below).
const NAV = [
  { id:"dashboard", label:"ภาพรวม",      m:"ภาพรวม", icon:"grid" },
  // badge is computed at render (liveBadge) — a value here would be frozen at load time,
  // when DATA still holds the demo schedule (showed "29" to brand-new schools)
  { id:"schedule",  label:"ตารางเรียน",  m:"ตาราง", icon:"calendar", liveBadge:()=>DATA.SCHEDULE.length },
  { id:"attendance",label:"เช็คชื่อ",     m:"เช็คชื่อ", icon:"clipboard" },
  { id:"homework",  label:"การบ้าน",      m:"การบ้าน", icon:"book" },
  { id:"students",  label:"นักเรียน",     m:"นักเรียน", icon:"users" },
  { id:"teachers",  label:"ครูผู้สอน",    m:"ครู", icon:"teacher" },
  { id:"finance",   label:"การเงิน & คอร์ส", m:"การเงิน", icon:"wallet" },
  { id:"referrals", label:"แนะนำเพื่อน",   m:"แนะนำ", icon:"gift" },
  { id:"reports",   label:"รายงาน",       m:"รายงาน", icon:"chart" },
  { id:"settings",  label:"ตั้งค่า",       m:"ตั้งค่า", icon:"settings" },
  { id:"superadmin",label:"Platform",      m:"Platform", icon:"chart", _adminOnly:true },
];
// Page access is driven by the logged-in user's resolved permissions (DATA._perms).
// 'settings' stays owner/admin only (staff & permission management is sensitive).
// A page with level 'none' is hidden; 'view'/'manage' make it visible.
const PERM_LEVELS = { none:0, view:1, manage:2 };
function pageLevel(pageId){
  const p = (DATA._perms && DATA._perms.pages) || {};
  // pages not in the grid (settings, dashboard fallback) default to visible for owner/admin scope
  if(pageId in p) return p[pageId] || 'none';
  return (DATA._perms && DATA._perms.scope==='all') ? 'manage' : 'view';
}
function canAccess(pageId, role){
  if(pageId==='settings') return role==='owner' || role==='admin';
  if(pageId==='superadmin') return !!(DATA._isPlatformAdmin);
  return PERM_LEVELS[pageLevel(pageId)] >= 1;
}
// ---- Plan feature gating (mirrors server plans.js entitlements) ----
// Which nav page requires which plan feature. Pages not listed are available on every plan.
const PLAN_PAGE_FEATURE = { homework:'homework', referrals:'points', reports:'reports' };
// Demo mode or a backend that didn't send entitlements ⇒ allow (graceful, never hard-block on missing data).
function planHas(feat){
  if(!feat) return true;
  if(!DATA._isLiveMode) return true;
  if(!DATA._features) return true;
  return !!DATA._features[feat];
}
function pageLocked(pageId){
  const f = PLAN_PAGE_FEATURE[pageId];
  return f ? !planHas(f) : false;
}
// Upgrade-prompt panel shown in place of a feature the current plan doesn't include.
function LockedFeature({ feat, onUpgrade, go }){
  const META = {
    homework: { icon:'📚', title:'การบ้าน', desc:'มอบหมายการบ้านและส่งแจ้งเตือนถึงผู้ปกครองผ่าน LINE อัตโนมัติ พร้อมติดตามสถานะการส่งงาน' },
    points:   { icon:'🎁', title:'แต้มสะสม & แนะนำเพื่อน', desc:'สะสมแต้มจากการเข้าเรียน ระดับสมาชิก และระบบแนะนำเพื่อนรับแต้มทั้งผู้แนะนำและเพื่อนใหม่' },
    reports:  { icon:'📈', title:'รายงาน & พยากรณ์รายได้', desc:'กราฟรายได้ย้อนหลัง พยากรณ์ยอดเดือนหน้า และตั้งเป้าธุรกิจวัดผลได้จริง' },
    booking:  { icon:'🗓️', title:'จองคลาสออนไลน์', desc:'ให้ผู้ปกครองและลูกค้าใหม่จองคลาสเรียนกลุ่ม/เดี่ยว/ชดเชย/ทดลองเองผ่านลิงก์' },
    autobill: { icon:'🧾', title:'วางบิลอัตโนมัติ', desc:'ออกบิลต่อคอร์สและส่ง LINE ให้อัตโนมัติเมื่อคอร์สใกล้หมด ส่วนลดรายคนติดไปทุกบิล' },
  };
  const m = META[feat] || { icon:'🔒', title:'ฟีเจอร์นี้', desc:'' };
  return (
    <div style={{ maxWidth:480, margin:'56px auto', textAlign:'center', padding:'40px 28px',
       background:'var(--card,#fff)', border:'1px solid var(--border)', borderRadius:18 }}>
      <div style={{ fontSize:46, marginBottom:10 }}>{m.icon}</div>
      <span style={{ display:'inline-block', fontSize:12, fontWeight:800, letterSpacing:'.04em',
        color:'var(--accent-ink,#B45309)', background:'var(--accent-soft,#FEF3C7)', padding:'4px 12px', borderRadius:20, marginBottom:12 }}>{t('ACADEMY ขึ้นไป')}</span>
      <div style={{ fontWeight:800, fontSize:21, marginBottom:8 }}>{t(m.title)}</div>
      <div style={{ fontSize:14.5, color:'var(--text-2)', marginBottom:22, lineHeight:1.6 }}>{t(m.desc)}</div>
      {DATA.isSchoolAdmin()
        ? <button className="btn btn-primary" onClick={onUpgrade} style={{ minWidth:240 }}>
            {t('เลือกแพ็กเกจ ACADEMY')}
          </button>
        : <div style={{ fontSize:13.5, color:'var(--text-3)' }}>{t('ติดต่อเจ้าของโรงเรียนเพื่อเปิดใช้ฟีเจอร์นี้')}</div>}
      <div style={{ marginTop:14 }}>
        <button className="btn btn-ghost btn-sm" onClick={()=>go('dashboard')}>{t('กลับหน้าภาพรวม')}</button>
      </div>
    </div>
  );
}
// default to full access until a live login resolves real perms (covers demo mode too)
if(!DATA._perms) DATA._perms = { scope:'all', pages:{} };
// component-level helper: may the current user MANAGE (write) this page?
DATA.can = function(pageId, level){ return PERM_LEVELS[pageLevel(pageId)] >= PERM_LEVELS[level||'view']; };
// owner/admin = the people who run the school's plan & settings (same rule as the ตั้งค่า page)
DATA.isSchoolAdmin = function(){ const r=(DATA._userRaw&&DATA._userRaw.role)||'owner'; return r==='owner'||r==='admin'; };
const TITLES = {
  dashboard:  { t:"ภาพรวม", s:"สรุปกิจกรรมโรงเรียนวันนี้" },
  schedule:   { t:"ตารางเรียน", s:"จองและจัดการคาบเรียนรายสัปดาห์" },
  attendance: { t:"เช็คชื่อเข้าเรียน", s:"บันทึกการเข้าเรียนรายวัน" },
  homework:   { t:"การบ้าน", s:"มอบหมายและแจ้งการบ้านผ่าน LINE" },
  students:   { t:"นักเรียน", s:"ข้อมูลนักเรียนและความคืบหน้า" },
  teachers:   { t:"ครูผู้สอน", s:"ครูและการคำนวณค่าสอน" },
  finance:    { t:"การเงิน & คอร์ส", s:"ใบเสร็จ การชำระเงิน และแพ็กเกจ" },
  referrals:  { t:"แนะนำเพื่อน", s:"ระบบแนะนำเพื่อนรับแต้มสะสม" },
  reports:    { t:"รายงานสรุป", s:"ภาพรวมผลการดำเนินงานรายเดือน" },
  settings:   { t:"ตั้งค่า", s:"ข้อมูลโรงเรียนและบัญชีผู้ใช้" },
  superadmin: { t:"Platform Dashboard", s:"ภาพรวมโรงเรียนทั้งหมดบน skooldee" },
};

const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{
  "primary": "#009488",
  "fontBody": "Work Sans",
  "fontHead": "Work Sans",
  "nearLimit": 2,
  "radius": 12
}/*EDITMODE-END*/;

/* ---- Notification Bell Panel ---- */
/* phone account menu — who's signed in + change password + log out */
function SkdAccountMenu({ onClose, onChangePw, onLogout }){
  React.useEffect(()=>{
    const h = ()=>onClose();
    document.addEventListener('mousedown', h);
    return ()=>document.removeEventListener('mousedown', h);
  },[]);
  const item = { display:'flex', alignItems:'center', gap:10, width:'100%', padding:'12px 14px', border:0,
    background:'none', cursor:'pointer', fontSize:14, fontWeight:600, color:'var(--text)', textAlign:'left' };
  return (
    <div onMouseDown={e=>e.stopPropagation()}
      style={{ position:'absolute', top:'calc(100% + 8px)', right:0, width:240,
        background:'var(--surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-lg)',
        boxShadow:'var(--shadow-lg)', zIndex:500, overflow:'hidden' }}>
      <div style={{ padding:'12px 14px', borderBottom:'1px solid var(--border)' }}>
        <div style={{ fontWeight:700, fontSize:14 }}>{DATA.SCHOOL.owner}</div>
        <div style={{ fontSize:12, color:'var(--text-3)' }}>{DATA.SCHOOL.ownerRole} · {DATA.SCHOOL.name}</div>
      </div>
      <button style={item} onClick={onChangePw}><Icon n="key" size={17}/> {t('เปลี่ยนรหัสผ่าน')}</button>
      <button style={{ ...item, color:'var(--danger)', borderTop:'1px solid var(--border)' }} onClick={onLogout}>
        <Icon n="logout" size={17}/> {t('ออกจากระบบ')}
      </button>
    </div>
  );
}

function NotifPanel({ nearStudents, overdueHW, onClose, go }){
  React.useEffect(()=>{
    const h = ()=>onClose();
    document.addEventListener('mousedown', h);
    return ()=>document.removeEventListener('mousedown', h);
  },[]);
  const total = nearStudents.length + overdueHW.length;
  return (
    <div onMouseDown={e=>e.stopPropagation()}
      style={{ position:'absolute', top:'calc(100% + 8px)', right:0, width:320, maxHeight:460,
        background:'var(--surface)', border:'1px solid var(--border)',
        borderRadius:'var(--radius-lg)', boxShadow:'var(--shadow-lg)',
        zIndex:500, overflow:'hidden', display:'flex', flexDirection:'column' }}>
      {/* header */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
        padding:'13px 16px 11px', borderBottom:'1px solid var(--border)', flexShrink:0 }}>
        <div style={{ fontWeight:700, fontSize:14 }}>การแจ้งเตือน{total>0?' ('+total+')':''}</div>
        <button className="icon-btn" style={{ width:28, height:28, border:0 }} onClick={onClose}><Icon n="x" size={14}/></button>
      </div>
      {/* body */}
      <div style={{ overflow:'auto', flex:1 }}>
        {total===0 && (
          <div style={{ padding:'32px 20px', textAlign:'center', color:'var(--text-3)', fontSize:13 }}>
            <div style={{ fontSize:26, marginBottom:8 }}>✓</div>ไม่มีการแจ้งเตือนใหม่
          </div>
        )}
        {nearStudents.length>0 && <>
          <div style={{ padding:'10px 16px 4px', fontSize:11, fontWeight:700, color:'var(--danger)', textTransform:'uppercase', letterSpacing:'.06em' }}>
            คอร์สใกล้หมด ({nearStudents.length})
          </div>
          {nearStudents.slice(0,6).map(s=>(
            <div key={s.id}
              onMouseDown={()=>{ go('students'); onClose(); }}
              style={{ display:'flex', alignItems:'center', gap:11, padding:'9px 16px', cursor:'pointer',
                borderBottom:'1px solid var(--border)' }}
              onMouseEnter={e=>e.currentTarget.style.background='var(--surface-2)'}
              onMouseLeave={e=>e.currentTarget.style.background=''}>
              <Avatar name={s.name} size={32}/>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontWeight:600, fontSize:13 }}>{s.name}</div>
                <div style={{ fontSize:11.5, color:'var(--danger)' }}>เหลือ {s.remaining} ครั้ง · ควรต่อคอร์ส</div>
              </div>
              <Icon n="chevron-right" size={14} style={{ color:'var(--text-3)' }}/>
            </div>
          ))}
        </>}
        {overdueHW.length>0 && <>
          <div style={{ padding:'10px 16px 4px', fontSize:11, fontWeight:700, color:'#B45309', textTransform:'uppercase', letterSpacing:'.06em' }}>
            การบ้านค้างส่ง ({overdueHW.length})
          </div>
          {overdueHW.slice(0,5).map(h=>(
            <div key={h.id}
              onMouseDown={()=>{ go('homework'); onClose(); }}
              style={{ display:'flex', alignItems:'center', gap:11, padding:'9px 16px', cursor:'pointer',
                borderBottom:'1px solid var(--border)' }}
              onMouseEnter={e=>e.currentTarget.style.background='var(--surface-2)'}
              onMouseLeave={e=>e.currentTarget.style.background=''}>
              <div style={{ width:32, height:32, borderRadius:'var(--radius-sm)', display:'grid', placeItems:'center',
                background:'#FEF3C7', color:'#B45309', flexShrink:0 }}><Icon n="book" size={14}/></div>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontWeight:600, fontSize:13, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{h.student}</div>
                <div style={{ fontSize:11.5, color:'#B45309', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>ค้าง: {h.title}</div>
              </div>
              <Icon n="chevron-right" size={14} style={{ color:'var(--text-3)' }}/>
            </div>
          ))}
        </>}
      </div>
    </div>
  );
}

function App({ liveLogout }){
  useDataVersion();
  const [tw, setTweak] = useTweaks(TWEAK_DEFAULTS);
  const [page, setPage] = useState(()=> localStorage.getItem("bm-page") || "dashboard");
  const [changingPw, setChangingPw] = useState(false);
  const [acctOpen, setAcctOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [checkoutOk, setCheckoutOk] = useState(false);

  React.useEffect(()=>{
    const p = new URLSearchParams(window.location.search);
    if(p.get('checkout') === 'success'){
      setCheckoutOk(true);
      history.replaceState({}, '', window.location.pathname);
      setTimeout(()=>setCheckoutOk(false), 10000);
    }
  }, []);

  // Upgrade entry points (locked-feature prompts) route to the plan picker in
  // Settings ▸ แพ็กเกจของฉัน, so the user chooses STUDIO/ACADEMY + monthly/yearly
  // there instead of being sent straight to ACADEMY checkout.
  const doUpgrade = ()=>{
    DATA._settingsJump = 'plan';
    go('settings');
    bumpData();
  };

  React.useEffect(()=>{
    const r = document.documentElement.style;
    r.setProperty("--primary", tw.primary);
    r.setProperty("--primary-ink", `color-mix(in oklch, ${tw.primary} 72%, black)`);
    r.setProperty("--primary-soft", `color-mix(in oklch, ${tw.primary} 13%, white)`);
    r.setProperty("--primary-soft2", `color-mix(in oklch, ${tw.primary} 26%, white)`);
    r.setProperty("--ff-ui", `"${tw.fontBody}","IBM Plex Sans Thai",system-ui,sans-serif`);
    r.setProperty("--ff-display", `"${tw.fontHead}","${tw.fontBody}",system-ui,sans-serif`);
    r.setProperty("--radius", tw.radius+"px");
    r.setProperty("--radius-sm", (tw.radius-5)+"px");
    r.setProperty("--radius-lg", (tw.radius+6)+"px");
    DATA.setNearLimit(tw.nearLimit);
    bumpData();
  }, [tw.primary, tw.fontBody, tw.fontHead, tw.radius, tw.nearLimit]);

  const nearN = DATA.STUDENTS.filter(DATA.isNearEnding).length;
  const nearStudents = DATA.STUDENTS.filter(DATA.isNearEnding);
  const overdueHW = (DATA.HOMEWORK||[]).filter(h=>h.status!=='done' && DATA.isOverdue&&DATA.isOverdue(h));
  const [searchQ, setSearchQ] = useState('');
  const go = (p)=>{ setPage(p); localStorage.setItem("bm-page", p); window.scrollTo(0,0); };
  const onSearch = (q)=>{
    setSearchQ(q);
    if(q.trim().length>0 && page!=='students') go('students');
  };
  // expose search query so Students screen can read it
  DATA._searchQ = searchQ;

  const role = (DATA._userRaw && DATA._userRaw.role) || 'owner';
  const visibleNav = NAV.filter(n=>canAccess(n.id, role));
  const mobNav = visibleNav.filter(n=>!n._adminOnly);
  const allowed = canAccess(page, role);
  // the remembered page (bm-page) may belong to someone else who used this device
  // (e.g. the owner's ตั้งค่า) → open this user's first allowed page, not a 🔒 screen
  React.useEffect(()=>{
    if(!allowed && visibleNav.length){
      const home = visibleNav.find(n=>n.id==='dashboard') || visibleNav[0];
      if(home.id!==page) go(home.id);
    }
  }, [allowed, page, role]);
  const Screen = { dashboard:Dashboard, schedule:Schedule, attendance:Attendance, homework:Homework, students:Students, teachers:Teachers, finance:Finance, referrals:Referrals, reports:Reports, settings:Settings, superadmin:SuperAdmin }[page];
  const ti = TITLES[page];

  return (
    <div className="app">
      {/* ---- sidebar ---- */}
      <nav className="sidebar">
        <div className="brand">
          <div className="brand-mark">{DATA.SCHOOL.mark}</div>
          <div>
            <div className="brand-name">{DATA.SCHOOL.name}</div>
            <div className="brand-sub">{DATA.SCHOOL.sub}</div>
          </div>
        </div>

        <div className="nav-section">{t("เมนูหลัก")}</div>
        {visibleNav.map((n,i)=>(
          <React.Fragment key={n.id}>
            {n._adminOnly && <div style={{ height:1, background:'var(--border)', margin:'8px 0 6px', opacity:.6 }}/>}
            <button className={"nav-item"+(page===n.id?" active":"")} onClick={()=>go(n.id)}>
              <Icon n={n.icon} size={20}/>
              <span>{t(n.label)}</span>
              {pageLocked(n.id)
                ? <span className="nav-badge" style={{ background:'var(--accent-soft,#FEF3C7)', color:'var(--accent-ink,#B45309)', fontSize:10, fontWeight:800, letterSpacing:'.03em' }}>ACADEMY</span>
                : (n.liveBadge && n.liveBadge()>0) ? <span className="nav-badge">{n.liveBadge()}</span> : null}
            </button>
          </React.Fragment>
        ))}

        <div className="side-foot">
          {(()=>{
            const sch = DATA._schoolRaw || {};
            const planType = sch.plan || 'trial';
            const planExpires = sch.plan_expires;
            if(!DATA._isLiveMode || !DATA.isSchoolAdmin()) return null;
            const isPaid = ['studio','academy','enterprise'].includes(planType);
            const daysRaw = planExpires ? Math.ceil((new Date(planExpires)-Date.now())/86400_000) : null;
            const daysLeft = daysRaw===null ? null : Math.max(0, daysRaw);
            const expired = planType==='cancelled' || (daysRaw!==null && daysRaw<=0);
            const openPlan = ()=>{ try{ localStorage.setItem('bm-settings-section','plan'); }catch{} go('settings'); };
            // PAID + still valid → compact "current plan" chip (click → Settings ▸ แพ็กเกจของฉัน)
            if(isPaid && !expired){
              return (
                <button onClick={openPlan} title={t("ดูรายละเอียดแพ็กเกจ")}
                  style={{ width:'100%', marginBottom:10, padding:'11px 13px', borderRadius:'var(--radius)',
                    background:'var(--surface)', border:'1px solid var(--border)', cursor:'pointer', textAlign:'left',
                    display:'flex', alignItems:'center', gap:10 }}>
                  <PlanBadge plan={planType}/>
                  <span style={{ fontSize:11.5, color:'var(--text-2)' }}>
                    {daysLeft!==null ? t('ต่ออายุใน {n} วัน',{n:daysLeft}) : t('แพ็กเกจปัจจุบัน')}
                  </span>
                </button>
              );
            }
            // TRIAL / EXPIRED / CANCELLED → countdown + upgrade CTA
            return (
              <div style={{ marginBottom:10, padding:'12px 14px', borderRadius:'var(--radius)',
                background: expired?'var(--danger-soft)':'var(--primary-soft)',
                border:'1px solid '+(expired?'color-mix(in oklch,var(--danger) 25%,white)':'color-mix(in oklch,var(--primary) 20%,white)') }}>
                <div style={{ fontSize:12.5, fontWeight:700, marginBottom:5,
                  color: expired?'color-mix(in oklch,var(--danger) 80%,black)':'var(--primary-ink)' }}>
                  {expired ? t('❌ แพ็กเกจหมดอายุ') : daysLeft!==null ? t('⏱ ทดลองใช้: เหลือ {n} วัน',{n:daysLeft}) : t('⏱ ทดลองใช้ฟรี')}
                </div>
                {!expired && daysLeft!==null && daysLeft<=3 &&
                  <div style={{ fontSize:11.5, color:'var(--text-2)', marginBottom:8 }}>{t('อัปเกรดเพื่อใช้งานต่อไม่ขาดตอน')}</div>}
                <button onClick={openPlan}
                  className="btn btn-primary" style={{ width:'100%', fontSize:12.5, padding:'7px 10px' }}>
                  {t('เลือกแพ็กเกจ')}
                </button>
              </div>
            );
          })()}
          {nearN>0 && DATA.can('students','manage') && (
          <div className="side-card" style={{ marginBottom:10, background:"var(--danger-soft)", border:0 }}>
            <div style={{ fontSize:13, fontWeight:700, color:"color-mix(in oklch,var(--danger) 80%,black)" }}>{t('⚠️ คอร์สใกล้หมด {n} คน',{n:nearN})}</div>
            <div style={{ fontSize:12, color:"color-mix(in oklch,var(--danger) 65%,black)", margin:"3px 0 9px" }}>{t('ควรติดต่อชวนต่อคอร์ส')}</div>
            <button className="btn btn-sm" style={{ background:"var(--danger)", color:"#fff", width:"100%" }} onClick={()=>go("students")}>{t('ดูรายชื่อ')}</button>
          </div>
          )}
          <div className="user-chip">
            <Avatar name={DATA.SCHOOL.owner.replace(/^คุณ/,"")} size={38} color="var(--primary)"/>
            <div style={{ flex:1, minWidth:0 }}>
              <div className="un" style={{ fontWeight:600, fontSize:13.5 }}>{DATA.SCHOOL.owner}</div>
              <div className="ur" style={{ fontSize:11.5 }}>{DATA.SCHOOL.ownerRole}</div>
            </div>
            {liveLogout && <button className="icon-btn" style={{ width:32, height:32, border:0 }}
              onClick={()=>setChangingPw(true)} title={t("เปลี่ยนรหัสผ่าน")}>
              <Icon n="key" size={16}/>
            </button>}
            <button className="icon-btn" style={{ width:32, height:32, border:0 }}
              onClick={liveLogout||undefined} title={liveLogout?t("ออกจากระบบ"):undefined}>
              <Icon n="logout" size={17}/>
            </button>
          </div>
        </div>
      </nav>

      {/* ---- main ---- */}
      <div className="main">
        <header className="topbar">
          <div className="brand-mark only-mobile" style={{ width:34, height:34, fontSize:18, borderRadius:10 }}>{DATA.SCHOOL.mark}</div>
          <div style={{ flex:1, minWidth:0 }}>
            <div className="page-title">{t(ti.t)}</div>
            <div className="page-sub hide-mobile">{t(ti.s)}</div>
          </div>
          <div className="search">
            <Icon n="search" size={17}/>
            <input placeholder={t("ค้นหานักเรียน ครู หรือคอร์ส...")}
              value={searchQ}
              onChange={e=>onSearch(e.target.value)}
              onKeyDown={e=>e.key==='Escape'&&(setSearchQ(''),go('dashboard'))}/>
          </div>
          <button className="icon-btn" onClick={()=>setLang(getLang()==='th'?'en':'th')}
            title={getLang()==='th'?'Switch to English':'สลับเป็นภาษาไทย'}
            style={{ fontWeight:800, fontSize:12.5, letterSpacing:'.02em', width:'auto', padding:'0 11px', gap:5 }}>
            <Icon n="globe" size={17}/>
            {getLang()==='th'?'EN':'ไทย'}
          </button>
          <div style={{ position:'relative' }}>
            <button className="icon-btn" onMouseDown={e=>{ e.stopPropagation(); setNotifOpen(v=>!v); }}>
              <Icon n="bell" size={19}/>
              {(nearStudents.length>0||overdueHW.length>0) && <span className="dot"></span>}
            </button>
            {notifOpen && <NotifPanel nearStudents={nearStudents} overdueHW={overdueHW} onClose={()=>setNotifOpen(false)} go={go}/>}
          </div>
          {/* phone only: the sidebar (with its logout + change-password buttons) is hidden on
              narrow screens, and a teacher's bottom bar has no ตั้งค่า — this is their only way out */}
          {liveLogout && <div className="only-mobile" style={{ position:'relative' }}>
            <button className="icon-btn" aria-label={t('บัญชีของฉัน')} title={t('บัญชีของฉัน')}
              onMouseDown={e=>{ e.stopPropagation(); setAcctOpen(v=>!v); }} style={{ padding:0 }}>
              <Avatar name={DATA.SCHOOL.owner.replace(/^คุณ/,"")} size={30} color="var(--primary)"/>
            </button>
            {acctOpen && <SkdAccountMenu onClose={()=>setAcctOpen(false)}
              onChangePw={()=>{ setAcctOpen(false); setChangingPw(true); }} onLogout={liveLogout}/>}
          </div>}
        </header>

        {checkoutOk && (
          <div style={{ background:'#d1fae5', borderBottom:'1px solid #6ee7b7', padding:'11px 20px',
            fontSize:14, fontWeight:600, color:'#065f46', display:'flex', alignItems:'center', gap:8 }}>
            <span>✅</span> {t('ชำระเงินสำเร็จ! แผนของคุณจะเปิดใช้งานภายในไม่กี่นาที')}
            <button onClick={()=>setCheckoutOk(false)} style={{ marginLeft:'auto', background:'none', border:'none', cursor:'pointer', fontSize:16, color:'#065f46' }}>×</button>
          </div>
        )}
        <main className="content">
          {allowed
            ? (pageLocked(page)
                ? <LockedFeature feat={PLAN_PAGE_FEATURE[page]} go={go} onUpgrade={doUpgrade}/>
                : <Screen go={go}/>)
            : <div style={{ textAlign:'center', padding:'72px 24px', color:'var(--text-3)' }}>
                <div style={{ fontSize:42, marginBottom:12 }}>🔒</div>
                <div style={{ fontWeight:700, fontSize:16, color:'var(--text)' }}>{t('ไม่มีสิทธิ์เข้าถึงหน้านี้')}</div>
                <div style={{ fontSize:13.5, marginTop:6 }}>{t('บัญชีของคุณไม่สามารถดูส่วนนี้ได้ — ติดต่อเจ้าของโรงเรียน')}</div>
                <button className="btn btn-primary" style={{ marginTop:18 }} onClick={()=>go('dashboard')}>{t('กลับหน้าภาพรวม')}</button>
              </div>}
        </main>
      </div>

      {/* ---- mobile bottom nav ---- */}
      <nav className="mobnav">
        {mobNav.map(n=>(
          <button key={n.id} className={page===n.id?"active":""} onClick={()=>go(n.id)}>
            <Icon n={n.icon} size={20}/>
            <span>{t(n.m)}</span>
          </button>
        ))}
      </nav>

      {changingPw && <ChangePasswordModal onClose={()=>setChangingPw(false)}/>}
      {/* ---- Tweaks ---- */}
      <TweaksPanel>
        <TweakSection label={t("สีแบรนด์")}/>
        <TweakColor label={t("สีหลัก")} value={tw.primary}
          options={["#009488","#7C3AED","#0EA5E9","#059669","#E11D48"]}
          onChange={(v)=>setTweak("primary", v)}/>
        <TweakSlider label={t("ความมนขอบ")} value={tw.radius} min={4} max={20} step={2} unit="px"
          onChange={(v)=>setTweak("radius", v)}/>
        <TweakSection label={t("ตัวอักษร")}/>
        <TweakSelect label={t("ฟอนต์เนื้อหา")} value={tw.fontBody}
          options={["Work Sans","IBM Plex Sans Thai","Noto Sans Thai","Sarabun","Prompt","Kanit"]}
          onChange={(v)=>setTweak("fontBody", v)}/>
        <TweakSelect label={t("ฟอนต์หัวข้อ")} value={tw.fontHead}
          options={["Work Sans","Prompt","Kanit","Mitr","IBM Plex Sans Thai"]}
          onChange={(v)=>setTweak("fontHead", v)}/>
        <TweakSection label={t("การแจ้งเตือน")}/>
        <TweakSlider label={t("เตือนเมื่อคอร์สเหลือ ≤")} value={tw.nearLimit} min={1} max={4} unit={t(" ครั้ง")}
          onChange={(v)=>setTweak("nearLimit", v)}/>
      </TweaksPanel>
    </div>
  );
}

/* ---- Change Password Modal ---- */
function ChangePasswordModal({ onClose }){
  const [f,setF]   = useState({cur:'',nxt:'',cfm:''});
  const [busy,setBusy] = useState(false);
  const [err,setErr]   = useState('');
  const [ok,setOk]     = useState(false);
  const set = (k,v)=>setF(p=>({...p,[k]:v}));

  const submit = async(e)=>{
    e.preventDefault();
    if(f.nxt!==f.cfm){ setErr('รหัสผ่านใหม่ไม่ตรงกัน'); return; }
    if(f.nxt.length<6){ setErr('รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร'); return; }
    setBusy(true); setErr('');
    try{
      await window.API.changePassword(f.cur, f.nxt);
      setOk(true); setTimeout(onClose, 1800);
    }catch(ex){ setErr(ex.message||'เปลี่ยนรหัสผ่านไม่สำเร็จ'); setBusy(false); }
  };

  const inp = { width:'100%', padding:'9px 13px', borderRadius:9, border:'1.5px solid var(--border)',
                fontSize:14, background:'var(--surface)', color:'var(--text)', boxSizing:'border-box', outline:'none' };
  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.45)', display:'flex',
                  alignItems:'center', justifyContent:'center', zIndex:999, padding:20 }}
      onClick={e=>{ if(e.target===e.currentTarget) onClose(); }}>
      <div style={{ background:'var(--surface)', borderRadius:20, padding:'32px 28px', width:'100%', maxWidth:380, boxShadow:'var(--shadow-lg)' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:20 }}>
          <div style={{ fontWeight:700, fontSize:17 }}>เปลี่ยนรหัสผ่าน</div>
          <button className="icon-btn" style={{ border:0 }} onClick={onClose}><Icon n="x" size={18}/></button>
        </div>
        {ok ? (
          <div style={{ textAlign:'center', padding:'20px 0', color:'var(--ok)', fontWeight:600, fontSize:15 }}>✓ เปลี่ยนรหัสผ่านสำเร็จแล้ว</div>
        ) : (
          <form onSubmit={submit}>
            {err && <div style={{ background:'var(--danger-soft)', color:'var(--danger)', borderRadius:8, padding:'9px 13px', fontSize:13, marginBottom:14 }}>{err}</div>}
            <div style={{ marginBottom:12 }}>
              <label style={{ display:'block', fontWeight:600, fontSize:13, marginBottom:6 }}>รหัสผ่านปัจจุบัน</label>
              <input type="password" required value={f.cur} onChange={e=>set('cur',e.target.value)} autoComplete="current-password" style={inp}/>
            </div>
            <div style={{ marginBottom:12 }}>
              <label style={{ display:'block', fontWeight:600, fontSize:13, marginBottom:6 }}>รหัสผ่านใหม่ (≥ 6 ตัวอักษร)</label>
              <input type="password" required value={f.nxt} onChange={e=>set('nxt',e.target.value)} autoComplete="new-password" style={inp}/>
            </div>
            <div style={{ marginBottom:20 }}>
              <label style={{ display:'block', fontWeight:600, fontSize:13, marginBottom:6 }}>ยืนยันรหัสผ่านใหม่</label>
              <input type="password" required value={f.cfm} onChange={e=>set('cfm',e.target.value)} autoComplete="new-password" style={inp}/>
            </div>
            <button type="submit" className="btn btn-primary" style={{ width:'100%', padding:'11px', fontSize:14.5 }} disabled={busy}>
              {busy?'กำลังบันทึก…':'บันทึกรหัสผ่านใหม่'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

/* ---- Reset Password Screen (accessed via ?reset=TOKEN link in email) ---- */
function ResetPasswordScreen({ token, onDone }){
  const [nxt,setNxt]   = useState('');
  const [cfm,setCfm]   = useState('');
  const [busy,setBusy] = useState(false);
  const [err,setErr]   = useState('');
  const [ok,setOk]     = useState(false);

  const inp = { width:'100%', padding:'10px 14px', borderRadius:10,
                border:'1.5px solid var(--border)', fontSize:14,
                background:'var(--surface)', color:'var(--text)',
                boxSizing:'border-box', outline:'none' };

  const card = { background:'var(--surface)', border:'1px solid var(--border)', borderRadius:20,
                 padding:'36px 32px', width:'100%', maxWidth:400, boxShadow:'var(--shadow-lg)' };

  const submit = async(e)=>{
    e.preventDefault();
    if(nxt!==cfm){ setErr('รหัสผ่านไม่ตรงกัน'); return; }
    if(nxt.length<6){ setErr('รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร'); return; }
    setBusy(true); setErr('');
    try{
      await window.API.resetPassword(token, nxt);
      setOk(true);
      setTimeout(onDone, 1800);
    }catch(ex){
      setErr(ex.message==='reset link is invalid or expired' ? 'ลิงก์หมดอายุแล้ว กรุณาขอรีเซ็ตใหม่' : 'เกิดข้อผิดพลาด กรุณาลองใหม่');
      setBusy(false);
    }
  };

  return (
    <div style={{ minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center',
                  background:'var(--surface-2)', padding:20 }}>
      <div style={card}>
        <div style={{ display:'flex', alignItems:'center', gap:12, marginBottom:28 }}>
          <img src="/assets/logo-icon.svg" width="38" height="38" alt="skooldee"/>
          <div>
            <div style={{ fontWeight:700, fontSize:18, fontFamily:'var(--ff-display)' }}>skooldee</div>
            <div style={{ fontSize:11.5, color:'var(--text-3)' }}>ตั้งรหัสผ่านใหม่</div>
          </div>
        </div>
        {ok ? (
          <div style={{ textAlign:'center', padding:'20px 0' }}>
            <div style={{ fontSize:40, marginBottom:12 }}>✅</div>
            <div style={{ fontWeight:700, fontSize:17, marginBottom:8 }}>เปลี่ยนรหัสผ่านสำเร็จ!</div>
            <div style={{ color:'var(--text-2)', fontSize:13.5 }}>กำลังพาไปหน้าเข้าสู่ระบบ…</div>
          </div>
        ) : (
          <form onSubmit={submit}>
            <div style={{ fontWeight:700, fontSize:19, marginBottom:5 }}>ตั้งรหัสผ่านใหม่</div>
            <div style={{ color:'var(--text-2)', fontSize:13.5, marginBottom:22 }}>กรอกรหัสผ่านใหม่ที่ต้องการใช้งาน</div>
            {err && <div style={{ background:'var(--danger-soft)', color:'var(--danger)', borderRadius:8, padding:'9px 13px', fontSize:13, marginBottom:14 }}>{err}</div>}
            <div style={{ marginBottom:14 }}>
              <label style={{ display:'block', fontWeight:600, fontSize:13, marginBottom:6 }}>รหัสผ่านใหม่ (≥ 6 ตัวอักษร)</label>
              <input type="password" required value={nxt} onChange={e=>setNxt(e.target.value)}
                autoFocus autoComplete="new-password" style={inp}/>
            </div>
            <div style={{ marginBottom:20 }}>
              <label style={{ display:'block', fontWeight:600, fontSize:13, marginBottom:6 }}>ยืนยันรหัสผ่านใหม่</label>
              <input type="password" required value={cfm} onChange={e=>setCfm(e.target.value)}
                autoComplete="new-password" style={inp}/>
            </div>
            <button type="submit" disabled={busy} className="btn btn-primary"
              style={{ width:'100%', padding:'12px', fontSize:15, fontWeight:700 }}>
              {busy ? 'กำลังบันทึก…' : 'บันทึกรหัสผ่านใหม่'}
            </button>
          </form>
        )}
        <div style={{ textAlign:'center', marginTop:16, fontSize:13 }}>
          <button style={{ border:0, background:'none', color:'var(--primary)', cursor:'pointer', fontWeight:600 }}
            onClick={onDone}>← กลับหน้าเข้าสู่ระบบ</button>
        </div>
      </div>
    </div>
  );
}

/* ---- Entry point: demo mode skips auth, live mode requires login ---- */
if(window.__DEMO_MODE){
  ReactDOM.createRoot(document.getElementById("root")).render(<App/>);
} else {
  ReactDOM.createRoot(document.getElementById("root")).render(<AuthRoot/>);
}
