/* ============ บ้านมาริ — Homework (ระบบแจ้งการบ้าน) ============ */

/* Toast text for an assignment batch — reports what actually landed, not what was attempted.
   `info` = { failed, unsent, error }: `failed` never reached the server (a plan without
   homework rejects every one), `unsent` saved fine but the LINE push didn't go out. */
function hwSaveToast(notify, n, info){
  const f = (info && info.failed) || 0;
  const unsent = (info && info.unsent) || 0;
  if(!n) return `มอบหมายไม่สำเร็จ ❌ ${(info && info.error && info.error.message) || 'ลองใหม่อีกครั้ง'}`;
  const who = n>1 ? ` (${n} คน)` : "";
  let msg = (notify && unsent<n ? "มอบหมาย + แจ้ง LINE แล้ว" : "บันทึกการบ้านแล้ว") + who;
  if(unsent) msg += ` · ยังไม่ได้แจ้ง LINE ${unsent} คน (ยังไม่ได้ผูก LINE)`;
  if(f)      msg += ` · ไม่สำเร็จ ${f} คน`;
  return msg;
}
window.hwSaveToast = hwSaveToast;   // screens3's check-in drawer uses the same wording

/* ---- homework template library (persisted on the school as JSON) ---- */
const HW_TEMPLATE_SEED = [
  { title:"ทบทวนบทเรียนวันนี้", detail:"ฝึกซ้ำสิ่งที่เรียนในคาบให้คล่อง" },
  { title:"ฝึกสเกล", detail:"ฝึกสเกลช้าๆ ให้เสียงสม่ำเสมอ วันละ 10 นาที" },
  { title:"ฝึกอ่านโน้ต", detail:"อ่านโน้ตบทใหม่ ทีละห้อง" },
  { title:"ฝึกจังหวะกับเมโทรนอม", detail:"เปิดเมโทรนอมช้าๆ แล้วค่อยเพิ่มความเร็ว" },
  { title:"ฝึกเทคนิคนิ้ว", detail:"วอร์มนิ้วก่อนเล่นทุกครั้ง" },
  { title:"ท่องคอร์ด / จับคอร์ด", detail:"ฝึกเปลี่ยนคอร์ดให้ลื่นไหล" },
];
function hwTemplates(){
  let raw = DATA._schoolRaw && DATA._schoolRaw.homework_templates_json;
  if(raw==null){ try{ raw = localStorage.getItem("mari_hw_templates"); }catch(e){} }
  try{ const arr = typeof raw==="string" ? JSON.parse(raw) : raw; return Array.isArray(arr) ? arr.filter(t=>t&&t.title) : []; }
  catch(e){ return []; }
}
function hwSaveTemplates(arr){
  const seen=new Set(), clean=[];
  (arr||[]).forEach(t=>{
    if(!t||!t.title) return;
    const title=String(t.title).trim().slice(0,120); if(!title) return;
    const k=title.toLowerCase(); if(seen.has(k)) return; seen.add(k);
    clean.push({ title, detail:String(t.detail||"").trim().slice(0,500), cat:t.cat||null });
  });
  const capped=clean.slice(0,40);
  DATA._schoolRaw = Object.assign({}, DATA._schoolRaw||{}, { homework_templates_json: JSON.stringify(capped) });
  // dedicated endpoint is gated by homework:manage, so teachers (not just owner/admin) can save
  if(DATA._isLiveMode && window.API && window.API.saveHomeworkTemplates){
    window.API.saveHomeworkTemplates(capped).catch(e=>console.warn("[hwSaveTemplates]",e));
  } else {
    try{ localStorage.setItem("mari_hw_templates", JSON.stringify(capped)); }catch(e){}
  }
  bumpData();
  return capped;
}
// group homework rows into assignment batches (same title+detail+due+date = one batch)
function hwGroupHomework(rows){
  const map = new Map();
  (rows||[]).forEach(h=>{
    const key = [h.title||"", h.detail||"", h.due||"", h.assigned||""].join("|");
    let g = map.get(key);
    if(!g){ g = { key, title:h.title, detail:h.detail, due:h.due, assigned:h.assigned, cat:h.cat, items:[] }; map.set(key,g); }
    g.items.push(h);
  });
  const out=[];
  map.forEach(g=>{
    g.total = g.items.length;
    g.done  = g.items.filter(x=>x.status==="done").length;
    g.over  = g.items.some(x=>DATA.isOverdue&&DATA.isOverdue(x));
    g.notified = g.items.filter(x=>x.notified).length;
    out.push(g);
  });
  return out;
}
// resolve a batch's students back to roster ids (for the "ทำซ้ำ" prefill)
function hwBatchSids(g){
  const ids=new Set();
  (g.items||[]).forEach(it=>{
    const s = DATA.STUDENTS.find(x=> it._studentDbId && x._dbId===it._studentDbId) || DATA.STUDENTS.find(x=>x.name===it.student);
    if(s) ids.add(s.id);
  });
  return [...ids];
}

function Homework(){
  useDataVersion();
  const [filter, setFilter] = useState("all");   // all | pending | done | overdue
  const [assign, setAssign] = useState(false);
  const [preset, setPreset] = useState(null);     // prefill for "ทำซ้ำ"
  const [manageTpl, setManageTpl] = useState(false);
  const [line, setLine] = useState(null);         // homework being notified
  const [toast, showToast] = useToast();

  const all = DATA.HOMEWORK;
  const counts = {
    pending: all.filter(h=>h.status==="pending").length,
    done: all.filter(h=>h.status==="done").length,
    overdue: all.filter(DATA.isOverdue).length,
  };
  const pct = all.length ? Math.round(counts.done/all.length*100) : 0;

  const groups = hwGroupHomework(all).filter(g=>{
    if(filter==="pending") return g.done < g.total;
    if(filter==="done") return g.total>0 && g.done===g.total;
    if(filter==="overdue") return g.over;
    return true;   // all
  });

  const toggleDone = async (h)=>{
    const wasDone = h.status==="done";
    try{
      await DATA.updateHomework(h.id, { status: wasDone ? "pending" : "done" });
      bumpData();
      showToast(wasDone ? "ทำเครื่องหมายว่ายังไม่ส่ง" : "บันทึกว่าส่งแล้ว ✓");
    }catch(ex){
      bumpData();   // updateHomework already rolled the row back
      showToast("บันทึกไม่สำเร็จ ❌ " + ((ex && ex.message) || "ลองใหม่อีกครั้ง"));
    }
  };
  const repeatGroup = (g)=>{
    setPreset({ title:g.title, detail:(g.detail&&g.detail!=="-")?g.detail:"", sids:hwBatchSids(g), due:DATA.bkkDate(7) });
    setAssign(true);
  };
  const deleteGroup = (g)=>{
    if(!confirm(`ลบการบ้าน "${g.title}" ทั้งกลุ่ม (${g.total} คน)?`)) return;
    g.items.forEach(it=> DATA.deleteHomework ? DATA.deleteHomework(it.id) : (DATA.HOMEWORK=DATA.HOMEWORK.filter(x=>x.id!==it.id)));
    bumpData();
    showToast("ลบการบ้านแล้ว");
  };
  const deleteItem = (it)=>{
    if(!confirm(`ลบการบ้านของ ${DATA.dispName(it.student)}?`)) return;
    (DATA.deleteHomework||function(id){ DATA.HOMEWORK=DATA.HOMEWORK.filter(x=>x.id!==id); bumpData(); })(it.id);
    showToast("ลบการบ้านแล้ว");
  };

  return (
    <div className="content-inner">
      <div className="section-head">
        <div>
          <div style={{ fontFamily:"var(--ff-display)", fontWeight:700, fontSize:19 }}>การบ้าน &amp; แบบฝึกหัด</div>
          <div style={{ fontSize:13, color:"var(--text-3)" }}>มอบหมายและแจ้งเตือนผู้ปกครองผ่าน LINE</div>
        </div>
        <div style={{ display:"flex", gap:9 }}>
          <button className="btn btn-soft" onClick={()=>setManageTpl(true)}><Icon n="clipboard" size={17}/> คลังการบ้าน</button>
          <button className="btn btn-primary" onClick={()=>{ setPreset(null); setAssign(true); }}><Icon n="plus" size={18}/> มอบหมายการบ้าน</button>
        </div>
      </div>

      <div className="stat-grid" style={{ gridTemplateColumns:"repeat(3,1fr)", marginBottom:14 }}>
        <Stat label="รอส่ง" val={counts.pending} icon="clipboard" tone="var(--warn)" meta={<span style={{color:"var(--text-3)"}}>ชิ้นงาน</span>}/>
        <Stat label="ส่งแล้ว" val={counts.done} icon="check" tone="var(--ok)" meta={<span style={{color:"var(--text-3)"}}>ชิ้นงาน</span>}/>
        <Stat label="เกินกำหนด" val={counts.overdue} icon="bell" tone="var(--danger)" meta={<span style={{color:"var(--danger)"}}>ต้องติดตาม</span>}/>
      </div>

      {all.length>0 && (
        <div className="card" style={{ padding:"13px 18px", marginBottom:16, display:"flex", alignItems:"center", gap:14 }}>
          <div style={{ flex:1 }}>
            <div style={{ display:"flex", justifyContent:"space-between", fontSize:12.5, marginBottom:7 }}>
              <span style={{ color:"var(--text-2)", fontWeight:600 }}>ความคืบหน้าการส่งงาน</span>
              <span style={{ color:"var(--text-3)" }}>ส่งแล้ว {counts.done}/{all.length}</span>
            </div>
            <Progress value={counts.done} max={all.length} color="var(--ok)"/>
          </div>
          <div style={{ fontFamily:"var(--ff-display)", fontWeight:700, fontSize:22, color:"var(--ok)", minWidth:52, textAlign:"right" }}>{pct}%</div>
        </div>
      )}

      <div className="tag-filter" style={{ marginBottom:14 }}>
        {[["all","ทั้งหมด"],["pending","รอส่ง"],["done","ส่งแล้ว"],["overdue","เกินกำหนด"]].map(([k,l])=>(
          <button key={k} className={"chip"+(filter===k?" active":"")} onClick={()=>setFilter(k)}>{l}</button>
        ))}
      </div>

      <div style={{ display:"flex", flexDirection:"column", gap:12 }}>
        {groups.map(g=>(
          <HwGroupCard key={g.key} g={g} onToggleDone={toggleDone} onLine={setLine} onRepeat={repeatGroup} onDeleteGroup={deleteGroup} onDeleteItem={deleteItem}/>
        ))}
        {groups.length===0 && (
          <div className="card empty" style={{ padding:"34px 18px", textAlign:"center" }}>
            <div style={{ fontSize:30, marginBottom:6 }}>📚</div>
            <div style={{ fontWeight:600, marginBottom:3 }}>{filter==="all"?"ยังไม่มีการบ้าน":"ไม่มีการบ้านในหมวดนี้"}</div>
            {filter==="all" && <div style={{ fontSize:13, color:"var(--text-3)" }}>กด "มอบหมายการบ้าน" เพื่อเริ่มต้น หรือเลือกจากคลังการบ้าน</div>}
          </div>
        )}
      </div>

      {assign && <HomeworkAssign preset={preset} presetSids={preset?preset.sids:undefined} onClose={()=>{ setAssign(false); setPreset(null); }} onSaved={(notify,n,info)=>{ setAssign(false); setPreset(null); showToast(hwSaveToast(notify,n,info)); }}/>}
      {manageTpl && <HomeworkTemplates onClose={()=>setManageTpl(false)}/>}
      {line && <LineNotify student={DATA.STUDENTS.find(s=>s._dbId===line._studentDbId)||DATA.findStudent(line.student)||{name:line.student,cats:[line.cat],dur:60,guardian:"-",phone:"-",remaining:0,_dbId:line._studentDbId||null}} homework={line}
        onClose={()=>setLine(null)} onSent={(r)=>{ if(r&&r.sent){ Promise.resolve(DATA.updateHomework(line.id,{notified:true})).catch(()=>{}).then(bumpData); } setLine(null); showToast(DATA.lineResultMsg(r,"ส่งการบ้านผ่าน LINE แล้ว ✓")); }}/>}
      {toast}
    </div>
  );
}

/* ---- one assignment batch: grouped card, expandable to per-student rows ---- */
function HwGroupCard({ g, onToggleDone, onLine, onRepeat, onDeleteGroup, onDeleteItem }){
  const [open, setOpen] = useState(false);
  const cat = DATA.CATS[g.cat] || { color:"var(--text-3)", label:"" };
  const allDone = g.total>0 && g.done===g.total;
  const AV_MAX = 6;
  const shownAv = g.items.slice(0, AV_MAX);
  return (
    <div className="card hw-card" style={{ padding:"14px 18px", borderLeft:`3px solid ${cat.color}`, opacity: allDone?0.82:1 }}>
      <div style={{ display:"flex", alignItems:"flex-start", gap:14 }}>
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ display:"flex", alignItems:"center", gap:9, rowGap:5, flexWrap:"wrap", lineHeight:1.3 }}>
            <span style={{ fontWeight:700, fontSize:15.5, textDecoration: allDone?"line-through":"none" }}>{g.title}</span>
            <CatBadge cat={g.cat} small/>
            {g.total>1 && <span className="badge" style={{ background:"var(--surface-3)", color:"var(--text-2)", fontSize:11 }}>{g.total} คน</span>}
            {g.notified>0 && <span className="badge" style={{ background:"color-mix(in oklch,#06c755 14%,white)", color:"#057a3e", fontSize:11 }}><Icon n="check" size={12}/> แจ้งแล้ว{g.notified<g.total?` ${g.notified}/${g.total}`:""}</span>}
          </div>
          {g.detail&&g.detail!=="-" && <div style={{ fontSize:13, color:"var(--text-2)", marginTop:5 }}>{g.detail}</div>}
          <div style={{ fontSize:12.5, marginTop:5, color: g.over?"var(--danger)":"var(--text-3)", fontWeight: g.over?700:400, display:"flex", alignItems:"center", gap:5 }}>
            <Icon n="clock" size={13}/> {g.due ? `ส่งภายใน ${skdDateLabel(g.due)||g.due}` : "ไม่มีกำหนดส่ง"}{g.over?" · มีงานเกินกำหนด":""}
          </div>
        </div>
        <div style={{ display:"flex", flexDirection:"column", alignItems:"flex-end", gap:7, minWidth:118 }}>
          <div style={{ fontSize:12, color:"var(--text-3)" }}>ส่งแล้ว <b style={{ color:"var(--ok)" }}>{g.done}</b>/{g.total}</div>
          <div style={{ width:110 }}><Progress value={g.done} max={g.total||1} color="var(--ok)"/></div>
        </div>
      </div>

      <div style={{ display:"flex", alignItems:"center", gap:8, marginTop:12, flexWrap:"wrap" }}>
        <div style={{ display:"flex", flex:1, minWidth:80, cursor:"pointer" }} onClick={()=>setOpen(o=>!o)}>
          {shownAv.map((it,i)=>(
            <div key={it.id} title={DATA.dispName(it.student)} style={{ marginLeft:i?-9:0, border:"2px solid var(--surface)", borderRadius:"50%", opacity: it.status==="done"?0.5:1 }}><Avatar name={it.student} size={30}/></div>
          ))}
          {g.total>AV_MAX && <div style={{ marginLeft:-9, width:30, height:30, borderRadius:"50%", background:"var(--surface-3)", border:"2px solid var(--surface)", display:"grid", placeItems:"center", fontSize:11.5, fontWeight:700, color:"var(--text-2)" }}>+{g.total-AV_MAX}</div>}
        </div>
        <button className="btn btn-sm btn-ghost" onClick={()=>onRepeat(g)} title="มอบหมายซ้ำให้ชุดนักเรียนเดิม"><Icon n="plus" size={14}/> ทำซ้ำ</button>
        <button className="btn btn-sm btn-soft" onClick={()=>setOpen(o=>!o)}>
          {open?"ซ่อน":"รายคน"} <span style={{ display:"inline-flex", transform: open?"rotate(-90deg)":"rotate(90deg)", transition:"transform .15s" }}><Icon n="chevron" size={13}/></span>
        </button>
        <button className="icon-btn" style={{ width:32, height:32, border:0, color:"var(--text-3)" }} title="ลบทั้งกลุ่ม" onClick={()=>onDeleteGroup(g)}><Icon n="x" size={14}/></button>
      </div>

      {open && (
        <div style={{ marginTop:12, borderTop:"1px solid var(--border)", paddingTop:8, display:"flex", flexDirection:"column", gap:3 }}>
          {g.items.map(it=>{
            const done = it.status==="done";
            const over = DATA.isOverdue && DATA.isOverdue(it);
            return (
              <div key={it.id} style={{ display:"flex", alignItems:"center", gap:11, padding:"7px 4px" }}>
                <Avatar name={it.student} size={30}/>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:13.5, fontWeight:600, textDecoration: done?"line-through":"none", opacity: done?0.7:1, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{DATA.dispName(it.student)}</div>
                  <div style={{ fontSize:11.5, color: over&&!done?"var(--danger)":"var(--text-3)" }}>{done?"ส่งแล้ว ✓":(over?"เกินกำหนด":"รอส่ง")}{it.notified?" · แจ้ง LINE แล้ว":""}</div>
                </div>
                <button className="btn btn-sm" style={{ background: it.notified?"var(--surface-3)":"#06c755", color: it.notified?"var(--text-2)":"#fff" }} onClick={()=>onLine(it)}><Icon n="bell" size={13}/> LINE</button>
                <button className={"btn btn-sm "+(done?"btn-ghost":"btn-soft")} onClick={()=>onToggleDone(it)}>{done?"ส่งแล้ว ✓":"ทำเสร็จ"}</button>
                <button className="icon-btn" style={{ width:30, height:30, border:0, color:"var(--text-3)" }} title="ลบ" onClick={()=>onDeleteItem(it)}><Icon n="x" size={13}/></button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// teacher label helper: show the teacher only when one is actually set (drop the "(-)" noise)
function hwTeacherLabel(s){ const t=s&&s.teacher; return (t && t!=='-' && String(t).trim()) ? String(t).trim() : ''; }

function HomeworkAssign({ onClose, onSaved, presetSids, preset }){
  // multi-select: a Set of student ids that will all receive this homework
  // presetSids/preset pre-select students (attendance tab after class, or the "ทำซ้ำ" flow)
  const [sids, setSids] = useState(()=> new Set((preset&&preset.sids)||presetSids||[]));
  const [q, setQ] = useState("");                 // student search box
  const [title, setTitle] = useState(()=> preset?preset.title||"":"");
  const [detail, setDetail] = useState(()=> preset?preset.detail||"":"");
  const [tplSaved, setTplSaved] = useState(false);
  // default due date = 7 days from today (or carried from the batch we're repeating)
  const [due, setDue] = useState(()=> (preset&&preset.due) || DATA.bkkDate(7));
  // default the LINE-notify checkbox from the school's "เมื่อมอบหมายการบ้าน" pref (default ON)
  const [notify, setNotify] = useState(()=>{
    try{ const p=DATA._schoolRaw&&DATA._schoolRaw.notify_prefs; const o=typeof p==='string'?JSON.parse(p):p; return !o || o.homework!==false; }
    catch(e){ return true; }
  });
  useEffect(()=>{ const h=(e)=>e.key==="Escape"&&onClose(); window.addEventListener("keydown",h); return ()=>window.removeEventListener("keydown",h); },[]);

  // filter the roster by name / nickname / teacher / category label
  const needle = q.trim().toLowerCase();
  const shown = DATA.STUDENTS.filter(s=>{
    if(!needle) return true;
    const c = DATA.CATS[s.cats&&s.cats[0]];
    return [s.name, s.nickname, s.teacher, c&&c.label].some(v=> v && String(v).toLowerCase().includes(needle));
  });

  const toggle = (id)=> setSids(prev=>{ const n=new Set(prev); n.has(id)?n.delete(id):n.add(id); return n; });
  const allShownSelected = shown.length>0 && shown.every(s=>sids.has(s.id));
  const toggleAllShown = ()=> setSids(prev=>{
    const n=new Set(prev);
    if(allShownSelected) shown.forEach(s=>n.delete(s.id));
    else shown.forEach(s=>n.add(s.id));
    return n;
  });

  // whole-class quick-pick: one tap selects/clears every student of a subject
  const catGroups = (()=>{
    const m={};
    DATA.STUDENTS.forEach(s=>{ const k=s.cats&&s.cats[0]; if(!k) return; (m[k]=m[k]||[]).push(s.id); });
    return Object.keys(m).map(k=>({ k, label:(DATA.CATS[k]||{}).label||k, color:(DATA.CATS[k]||{}).color||"var(--text-3)", ids:m[k] }));
  })();
  const toggleCat = (ids)=> setSids(prev=>{ const n=new Set(prev); const on=ids.every(id=>n.has(id)); ids.forEach(id=> on?n.delete(id):n.add(id)); return n; });

  // template library first, then recent-history titles not already saved — one tap fills title+detail
  const templates = hwTemplates();
  const picks = (()=>{
    const out = templates.map(t=>({ title:t.title, detail:t.detail||"", cat:t.cat, lib:true }));
    const seen = new Set(out.map(t=>t.title.trim().toLowerCase()));
    for(const h of (DATA.HOMEWORK||[])){
      const t=(h.title||"").trim(); const k=t.toLowerCase();
      if(!t||seen.has(k)) continue; seen.add(k);
      out.push({ title:t, detail:(h.detail&&h.detail!=="-")?h.detail:"", lib:false });
      if(out.length>=12) break;
    }
    return out;
  })();
  const applyPick = (r)=>{ setTitle(r.title); setDetail(r.detail||""); };
  const saveAsTemplate = ()=>{
    if(!title.trim()) return;
    const picked = DATA.STUDENTS.filter(s=>sids.has(s.id));
    const c = (picked[0]&&picked[0].cats&&picked[0].cats[0])||null;
    hwSaveTemplates(hwTemplates().concat([{ title:title.trim(), detail:detail.trim(), cat:c }]));
    setTplSaved(true); setTimeout(()=>setTplSaved(false), 1600);
  };

  const [saving, setSaving] = useState(false);
  const canSave = !!title.trim() && sids.size>0 && !saving;
  // Wait for every assignment and report what actually happened. This used to fire the
  // requests without awaiting and call onSaved immediately, so a batch that failed for all
  // of them — a plan without homework returns 402 for every one — still showed
  // "มอบหมาย + แจ้ง LINE แล้ว (8 คน)" while nothing was saved.
  const save = async ()=>{
    if(!canSave) return;
    setSaving(true);
    const picked = DATA.STUDENTS.filter(s=>sids.has(s.id));
    const results = await Promise.allSettled(picked.map(stu=> Promise.resolve(
      DATA.addHomework({ _studentDbId:stu._dbId, student:stu.name, cat:(stu.cats&&stu.cats[0])||'piano', teacher:stu.teacher||'-', title:title.trim(), detail:detail.trim()||"-", due, notified:notify })
    )));
    const ok = results.filter(r=>r.status==='fulfilled');
    const failed = results.filter(r=>r.status==='rejected');
    // saved fine, but LINE didn't go out (no token / parent not linked / plan / API error)
    const unsent = notify ? ok.filter(r=> r.value && r.value.line && r.value.line.sent===false).length : 0;
    bumpData();
    setSaving(false);
    onSaved(notify, ok.length, { failed:failed.length, unsent, error: failed[0] && failed[0].reason });
  };

  return (
    <>
      <div className="scrim" onClick={onClose}></div>
      <div className="modal">
        <div className="modal-head">
          <div style={{ width:4, height:34, borderRadius:4, background:"var(--primary)" }}></div>
          <div style={{ flex:1 }}>
            <div style={{ fontFamily:"var(--ff-display)", fontWeight:700, fontSize:16 }}>มอบหมายการบ้าน</div>
            <div style={{ fontSize:12.5, color:"var(--text-3)" }}>ส่งแบบฝึกหัดและแจ้งผู้ปกครอง</div>
          </div>
          <button className="icon-btn" onClick={onClose}><Icon n="x" size={18}/></button>
        </div>
        <div className="modal-body" style={{ background:"var(--surface)" }}>
          <div className="field">
            <label style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline" }}>
              <span>นักเรียน</span>
              {sids.size>0 && <span style={{ color:"var(--primary)", fontWeight:700, fontSize:12.5 }}>เลือก {sids.size} คน</span>}
            </label>
            <div style={{ position:"relative" }}>
              <span style={{ position:"absolute", left:11, top:"50%", transform:"translateY(-50%)", color:"var(--text-3)", pointerEvents:"none", display:"flex" }}><Icon n="search" size={15}/></span>
              <input value={q} onChange={e=>setQ(e.target.value)} placeholder="ค้นหาชื่อนักเรียน / ครู / วิชา..." style={{ paddingLeft:32 }}/>
            </div>
            {catGroups.length>1 && (
              <div style={{ display:"flex", flexWrap:"wrap", gap:6, marginTop:8 }}>
                <span style={{ fontSize:12, color:"var(--text-3)", alignSelf:"center", marginRight:2 }}>มอบทั้งวิชา:</span>
                {catGroups.map(cg=>{
                  const on = cg.ids.every(id=>sids.has(id));
                  return (
                    <button type="button" key={cg.k} className={"chip"+(on?" active":"")} onClick={()=>toggleCat(cg.ids)}>
                      <span className="dotmark" style={{ background:cg.color }}></span>{cg.label} ({cg.ids.length})
                    </button>
                  );
                })}
              </div>
            )}
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", margin:"8px 2px 6px" }}>
              <button type="button" className="btn btn-sm btn-ghost" style={{ padding:"3px 8px", fontSize:12.5 }} onClick={toggleAllShown}>
                {allShownSelected ? "ยกเลิกที่แสดง" : `เลือกทั้งหมด${needle?" ที่ค้นหา":""} (${shown.length})`}
              </button>
              {sids.size>0 && <button type="button" className="btn btn-sm btn-ghost" style={{ padding:"3px 8px", fontSize:12.5, color:"var(--text-3)" }} onClick={()=>setSids(new Set())}>ล้างทั้งหมด</button>}
            </div>
            <div style={{ maxHeight:208, overflowY:"auto", border:"1px solid var(--border)", borderRadius:10, padding:4, background:"var(--surface-2)" }}>
              {shown.map(s=>{
                const c = DATA.CATS[s.cats&&s.cats[0]];
                const tl = hwTeacherLabel(s);
                const sel = sids.has(s.id);
                return (
                  <label key={s.id} style={{ display:"flex", alignItems:"center", gap:10, padding:"7px 8px", borderRadius:8, cursor:"pointer", background: sel?"color-mix(in oklch, var(--primary) 9%, transparent)":"transparent" }}>
                    <input type="checkbox" checked={sel} onChange={()=>toggle(s.id)} style={{ width:17, height:17, accentColor:"var(--primary)" }}/>
                    <Avatar name={s.name} size={28}/>
                    <span style={{ flex:1, minWidth:0, fontSize:13.5, fontWeight: sel?600:400, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                      {s.name}{c?` · ${c.label}`:""}{tl?` · ${tl}`:""}
                    </span>
                  </label>
                );
              })}
              {shown.length===0 && <div style={{ padding:"16px 8px", textAlign:"center", color:"var(--text-3)", fontSize:13 }}>ไม่พบนักเรียนที่ค้นหา</div>}
            </div>
          </div>
          {picks.length>0 && (
            <div className="field">
              <label style={{ display:"flex", alignItems:"center", gap:6 }}><Icon n="clipboard" size={14}/> เลือกจากคลัง / ใช้ซ้ำ</label>
              <div style={{ display:"flex", flexWrap:"wrap", gap:7 }}>
                {picks.map((r,i)=>{
                  const active = title.trim()===r.title;
                  return (
                    <button type="button" key={i} className={"chip"+(active?" active":"")} title={r.detail||r.title}
                      onClick={()=>applyPick(r)}
                      style={{ maxWidth:220, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                      {r.lib && <span className="dotmark" style={{ background:(DATA.CATS[r.cat]||{}).color||"var(--primary)" }}></span>}{r.title}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="field">
            <label style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline" }}>
              <span>หัวข้อการบ้าน</span>
              {title.trim() && <button type="button" className="btn btn-sm btn-ghost" style={{ padding:"2px 8px", fontSize:12, color: tplSaved?"var(--ok)":"var(--primary)" }} onClick={saveAsTemplate}>{tplSaved?"บันทึกแล้ว ✓":"+ บันทึกเข้าคลัง"}</button>}
            </label>
            <input value={title} onChange={e=>setTitle(e.target.value)} placeholder="เช่น ฝึกสเกล C เมเจอร์"/>
          </div>
          <div className="field"><label>รายละเอียด</label><textarea rows={3} value={detail} onChange={e=>setDetail(e.target.value)} placeholder="คำอธิบายเพิ่มเติม / สิ่งที่ต้องฝึก"></textarea></div>
          <div className="field"><label>กำหนดส่ง</label><input type="date" value={due} onChange={e=>setDue(e.target.value)}/><DateHint value={due}/></div>
          <label style={{ display:"flex", alignItems:"center", gap:10, fontSize:14, cursor:"pointer", padding:"4px 0" }}>
            <input type="checkbox" checked={notify} onChange={e=>setNotify(e.target.checked)} style={{ width:18, height:18, accentColor:"#06c755" }}/>
            แจ้งผู้ปกครองผ่าน LINE ทันทีหลังบันทึก
          </label>
        </div>
        <div className="modal-foot">
          <button className="btn btn-ghost" style={{ flex:1 }} onClick={onClose}>ยกเลิก</button>
          <button className="btn btn-primary" style={{ flex:1.4 }} onClick={save} disabled={!canSave} title={!canSave?"เลือกนักเรียนและกรอกหัวข้อก่อน":""}>
            {saving ? 'กำลังบันทึก…' : <><Icon n="check" size={17}/> บันทึกการบ้าน{sids.size>1?` (${sids.size})`:""}</>}
          </button>
        </div>
      </div>
    </>
  );
}
window.Homework = Homework;
window.HomeworkAssign = HomeworkAssign;

/* ---- คลังการบ้าน: manage the reusable template library ---- */
function HomeworkTemplates({ onClose }){
  useDataVersion();
  const [list, setList] = useState(()=> hwTemplates());
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [cat, setCat] = useState("");
  useEffect(()=>{ const h=(e)=>e.key==="Escape"&&onClose(); window.addEventListener("keydown",h); return ()=>window.removeEventListener("keydown",h); },[]);
  const persist = (next)=>{ setList(hwSaveTemplates(next)); };
  const add = ()=>{ if(!title.trim()) return; persist(list.concat([{ title:title.trim(), detail:detail.trim(), cat:cat||null }])); setTitle(""); setDetail(""); };
  const del = (i)=> persist(list.filter((_,idx)=>idx!==i));
  const addSeed = ()=> persist(list.concat(HW_TEMPLATE_SEED));
  return (
    <>
      <div className="scrim" onClick={onClose}></div>
      <div className="modal">
        <div className="modal-head">
          <div style={{ width:4, height:34, borderRadius:4, background:"var(--primary)" }}></div>
          <div style={{ flex:1 }}>
            <div style={{ fontFamily:"var(--ff-display)", fontWeight:700, fontSize:16 }}>คลังการบ้าน</div>
            <div style={{ fontSize:12.5, color:"var(--text-3)" }}>เก็บแบบฝึกหัดที่ใช้บ่อย ไว้แตะเลือกตอนมอบหมาย</div>
          </div>
          <button className="icon-btn" onClick={onClose}><Icon n="x" size={18}/></button>
        </div>
        <div className="modal-body" style={{ background:"var(--surface)" }}>
          <div style={{ display:"flex", flexDirection:"column", gap:8, marginBottom:16 }}>
            {list.map((t,i)=>(
              <div key={i} style={{ display:"flex", alignItems:"center", gap:11, padding:"10px 12px", background:"var(--surface-2)", border:"1px solid var(--border)", borderRadius:10 }}>
                <span className="dotmark" style={{ background:(DATA.CATS[t.cat]||{}).color||"var(--text-3)" }}></span>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontWeight:600, fontSize:13.5 }}>{t.title}</div>
                  {t.detail && <div style={{ fontSize:12, color:"var(--text-3)", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{t.detail}</div>}
                </div>
                <button className="icon-btn" style={{ width:30, height:30, border:0, color:"var(--text-3)" }} title="ลบ" onClick={()=>del(i)}><Icon n="x" size={14}/></button>
              </div>
            ))}
            {list.length===0 && (
              <div style={{ textAlign:"center", padding:"18px 8px", color:"var(--text-3)", fontSize:13 }}>
                ยังไม่มีแม่แบบในคลัง<br/>
                <button type="button" className="btn btn-sm btn-soft" style={{ marginTop:10 }} onClick={addSeed}><Icon n="plus" size={14}/> เพิ่มชุดตัวอย่าง</button>
              </div>
            )}
          </div>
          <div style={{ borderTop:"1px solid var(--border)", paddingTop:14 }}>
            <div className="field"><label>เพิ่มแม่แบบใหม่</label><input value={title} onChange={e=>setTitle(e.target.value)} placeholder="หัวข้อ เช่น ฝึกสเกล C เมเจอร์"/></div>
            <div className="field"><textarea rows={2} value={detail} onChange={e=>setDetail(e.target.value)} placeholder="รายละเอียด (ไม่บังคับ)"></textarea></div>
            <div className="field"><label>วิชา (ไม่บังคับ)</label>
              <div className="tag-filter">
                <button type="button" className={"chip"+(!cat?" active":"")} onClick={()=>setCat("")}>ทั่วไป</button>
                {Object.values(DATA.CATS).map(c=>(
                  <button type="button" key={c.key} className={"chip"+(cat===c.key?" active":"")} onClick={()=>setCat(c.key)}>
                    <span className="dotmark" style={{ background:c.color }}></span>{c.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn btn-ghost" style={{ flex:1 }} onClick={onClose}>ปิด</button>
          <button className="btn btn-primary" style={{ flex:1.4 }} onClick={add} disabled={!title.trim()}><Icon n="plus" size={17}/> เพิ่มเข้าคลัง</button>
        </div>
      </div>
    </>
  );
}
window.HomeworkTemplates = HomeworkTemplates;

/* ============ ระบบแนะนำเพื่อน (Referrals) ============ */
function Referrals(){
  useDataVersion();
  const [filter, setFilter] = useState("all");
  const [invite, setInvite] = useState(false);
  const [line, setLine] = useState(null);   // referral being shared
  const [toast, showToast] = useToast();

  const canManage = DATA.can('referrals','manage');   // view-only: the server refuses writes

  const all = DATA.REFERRALS;
  const counts = {
    joined: all.filter(r=>r.status==="joined").length,
    trial: all.filter(r=>r.status==="trial").length,
    invited: all.filter(r=>r.status==="invited").length,
  };
  const totalPts = all.filter(r=>r.rewarded).length * DATA.REF_REWARD;
  const list = all.filter(r=> filter==="all" || r.status===filter);

  // อันดับผู้แนะนำ (ตามจำนวนสมัครสำเร็จ)
  const leaders = DATA.STUDENTS.map(s=>({ s, st:DATA.refStats(s.name) }))
    .filter(x=>x.st.total>0).sort((a,b)=> b.st.joined-a.st.joined || b.st.total-a.st.total).slice(0,5);

  const convert = (r)=>{
    const order = { invited:"trial", trial:"joined", joined:"joined" };
    const next = order[r.status];
    DATA.setReferralStatus(r.id, next);
    bumpData();
    showToast(next==="joined" ? `เพื่อนสมัครแล้ว · ${r.referrer} ได้ +${DATA.REF_REWARD} แต้ม` : "อัปเดตสถานะแล้ว");
  };

  return (
    <div className="content-inner">
      <div className="section-head">
        <div>
          <div style={{ fontFamily:"var(--ff-display)", fontWeight:700, fontSize:19 }}>แนะนำเพื่อน</div>
          <div style={{ fontSize:13, color:"var(--text-3)" }}>ผู้แนะนำรับ {DATA.REF_REWARD} แต้มเมื่อเพื่อนสมัครเรียน</div>
        </div>
        {canManage && <button className="btn btn-primary" onClick={()=>setInvite(true)}><Icon n="plus" size={18}/> เพิ่มการแนะนำ</button>}
      </div>

      <div className="stat-grid" style={{ gridTemplateColumns:"repeat(4,1fr)", marginBottom:18 }}>
        <Stat label="สมัครสำเร็จ" val={counts.joined} icon="check" tone="var(--ok)" meta={<span style={{color:"var(--text-3)"}}>คน</span>}/>
        <Stat label="ทดลองเรียน" val={counts.trial} icon="star" tone="var(--warn)" meta={<span style={{color:"var(--text-3)"}}>รอติดตาม</span>}/>
        <Stat label="ส่งคำเชิญ" val={counts.invited} icon="bell" tone="var(--text-3)" meta={<span style={{color:"var(--text-3)"}}>รอตอบรับ</span>}/>
        <Stat label="แต้มที่จ่ายไป" val={totalPts} icon="wallet" tone="var(--primary)" meta={<span style={{color:"var(--text-3)"}}>สะสมรวม</span>}/>
      </div>

      <div style={{ display:"grid", gridTemplateColumns:"1.55fr 1fr", gap:18, alignItems:"start" }} className="dash-cols">
        {/* referral list */}
        <div>
          <div className="tag-filter" style={{ marginBottom:14 }}>
            {[["all","ทั้งหมด"],["joined","สมัครแล้ว"],["trial","ทดลอง"],["invited","ส่งคำเชิญ"]].map(([k,l])=>(
              <button key={k} className={"chip"+(filter===k?" active":"")} onClick={()=>setFilter(k)}>{l}</button>
            ))}
          </div>
          <div style={{ display:"flex", flexDirection:"column", gap:12 }}>
            {list.map(r=>{
              const cat = DATA.CATS[r.cat] || { color:"var(--text-3)" };
              const st = DATA.REF_STATUS[r.status];
              return (
                <div key={r.id} className="card" style={{ padding:"15px 18px", display:"flex", alignItems:"center", gap:14, borderLeft:`3px solid ${cat.color}` }}>
                  <div style={{ display:"flex", alignItems:"center", gap:-6 }}>
                    <Avatar name={r.referrer} size={40}/>
                    <div style={{ marginLeft:-10, zIndex:1, border:"2px solid var(--surface)", borderRadius:"50%" }}><Avatar name={r.friend} size={40}/></div>
                  </div>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:14.5 }}><b>{r.referrer}</b> <span style={{ color:"var(--text-3)" }}>แนะนำ</span> <b>{r.friend}</b></div>
                    <div style={{ fontSize:12.5, color:"var(--text-2)", marginTop:3, display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
                      <CatBadge cat={r.cat} small/>
                      <span style={{ color:"var(--text-3)" }}>{r.date}</span>
                      {r.rewarded && <span className="badge" style={{ background:"var(--primary-soft)", color:"var(--primary-ink)", fontSize:11 }}>+{DATA.REF_REWARD} แต้ม</span>}
                    </div>
                  </div>
                  <StatusBadge map={DATA.REF_STATUS} k={r.status}/>
                  <div className="hw-actions">
                    {r.status==="invited" && <button className="btn btn-sm" style={{ background:"#06c755", color:"#fff" }} onClick={()=>setLine(r)}><Icon n="bell" size={14}/> LINE</button>}
                    {r.status!=="joined"
                      ? (canManage && <button className="btn btn-soft btn-sm" onClick={()=>convert(r)}>{r.status==="invited"?"→ ทดลอง":"→ สมัครแล้ว"}</button>)
                      : <button className="btn btn-ghost btn-sm" disabled style={{ opacity:.6 }}>เสร็จสิ้น</button>}
                  </div>
                </div>
              );
            })}
            {list.length===0 && <div className="card empty">ไม่มีรายการในหมวดนี้</div>}
          </div>
        </div>

        {/* leaderboard + how it works */}
        <div style={{ display:"flex", flexDirection:"column", gap:18 }}>
          <div className="card card-pad">
            <SectionHead title="🏆 ผู้แนะนำยอดเยี่ยม"/>
            <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
              {leaders.map((x,i)=>(
                <div key={x.s.id} style={{ display:"flex", alignItems:"center", gap:11, padding:"8px 6px" }}>
                  <div style={{ width:22, textAlign:"center", fontWeight:700, fontFamily:"var(--ff-display)", color: i<3?"var(--primary)":"var(--text-3)" }}>{i+1}</div>
                  <Avatar name={x.s.name} size={34}/>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontWeight:600, fontSize:13.5 }}>{x.s.name}</div>
                    <div style={{ fontSize:11.5, color:"var(--text-3)" }}>แนะนำ {x.st.total} · สมัคร {x.st.joined}</div>
                  </div>
                  <span style={{ fontWeight:700, color:"var(--primary-ink)", fontSize:13.5 }}>+{x.st.earned}</span>
                </div>
              ))}
              {leaders.length===0 && <div style={{ fontSize:13, color:"var(--text-3)", padding:"8px 6px" }}>ยังไม่มีผู้แนะนำ</div>}
            </div>
          </div>

          <div className="card card-pad">
            <SectionHead title="วิธีการทำงาน"/>
            <div style={{ display:"flex", flexDirection:"column", gap:14 }}>
              {/* the steps describe what the system actually does: the admin records the
                  referral and advances it by hand — there is no code to enter anywhere */}
              {[["1","ชวนเพื่อน","นักเรียนส่งคำชวนให้เพื่อนผ่าน LINE"],
                ["2","บันทึกการแนะนำ","ทางโรงเรียนเพิ่มรายการแนะนำในระบบ"],
                ["3","ผู้แนะนำรับรางวัล","ได้ "+DATA.REF_REWARD+" แต้มเมื่อเพื่อนชำระคอร์ส"]].map(([n,t,d])=>(
                <div key={n} style={{ display:"flex", gap:12 }}>
                  <div style={{ width:28, height:28, flex:"0 0 28px", borderRadius:"50%", background:"var(--primary-soft)", color:"var(--primary-ink)", display:"grid", placeItems:"center", fontWeight:700, fontSize:13 }}>{n}</div>
                  <div><div style={{ fontWeight:600, fontSize:13.5 }}>{t}</div><div style={{ fontSize:12.5, color:"var(--text-3)" }}>{d}</div></div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {invite && <ReferralInvite onClose={()=>setInvite(false)} onSaved={()=>{ setInvite(false); showToast("เพิ่มการแนะนำแล้ว"); }}/>}
      {line && <LineNotify student={(()=>{ const s=DATA.STUDENTS.find(x=>x._dbId===line._referrerDbId)||DATA.findStudent(line.referrer)||{name:line.referrer,cats:[line.cat],dur:60,guardian:"-",phone:"-",remaining:0,points:0,_dbId:line._referrerDbId||null}; return {...s, _refFriend:line.friend}; })()}
        referral={line} onClose={()=>setLine(null)} onSent={(r)=>{ setLine(null); showToast(DATA.lineResultMsg(r,"ส่งโค้ดแนะนำผ่าน LINE แล้ว ✓")); }}/>}
      {toast}
    </div>
  );
}

function ReferralInvite({ onClose, onSaved }){
  const [rid, setRid] = useState(DATA.STUDENTS[0]?.id||"");
  const [friend, setFriend] = useState("");
  const [phone, setPhone] = useState("");
  const [cat, setCat] = useState("piano");
  useEffect(()=>{ const h=(e)=>e.key==="Escape"&&onClose(); window.addEventListener("keydown",h); return ()=>window.removeEventListener("keydown",h); },[]);
  const referrer = DATA.STUDENTS.find(s=>s.id===rid);
  const save = ()=>{ if(!friend.trim()||!referrer) return; DATA.addReferral({ _referrerDbId:referrer._dbId, referrer:referrer.name, friend:friend.trim(), phone:phone.trim()||null, cat }); bumpData(); onSaved(); };
  return (
    <>
      <div className="scrim" onClick={onClose}></div>
      <div className="modal">
        <div className="modal-head">
          <div style={{ width:4, height:34, borderRadius:4, background:"var(--primary)" }}></div>
          <div style={{ flex:1 }}>
            <div style={{ fontFamily:"var(--ff-display)", fontWeight:700, fontSize:16 }}>เพิ่มการแนะนำเพื่อน</div>
            <div style={{ fontSize:12.5, color:"var(--text-3)" }}>บันทึกว่าใครแนะนำเพื่อนใหม่</div>
          </div>
          <button className="icon-btn" onClick={onClose}><Icon n="x" size={18}/></button>
        </div>
        <div className="modal-body" style={{ background:"var(--surface)" }}>
          <div className="field"><label>ผู้แนะนำ (นักเรียนปัจจุบัน)</label>
            <select value={rid} onChange={e=>setRid(e.target.value)}>
              {DATA.STUDENTS.map(s=><option key={s.id} value={s.id}>{s.name} · {DATA.tierOf(s.points).label}</option>)}
            </select>
          </div>
          <div style={{ display:"flex", alignItems:"center", gap:10, padding:"11px 13px", background:"var(--primary-soft)", borderRadius:11, marginBottom:16 }}>
            <Icon n="star" size={17}/>
            <span style={{ fontSize:13, color:"var(--primary-ink)" }}>{referrer.name} จะได้รับ <b>{DATA.REF_REWARD} แต้ม</b> เมื่อเพื่อนสมัครและชำระคอร์ส</span>
          </div>
          <div style={{display:'flex',gap:12}}>
            <div className="field" style={{flex:2}}><label>ชื่อเพื่อนใหม่ / ผู้ปกครอง</label><input value={friend} onChange={e=>setFriend(e.target.value)} placeholder="เช่น น้องพีช"/></div>
            <div className="field" style={{flex:1}}><label>เบอร์ติดต่อ</label><input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="08x-xxx"/></div>
          </div>
          <div className="field"><label>สนใจคลาส</label>
            <div className="tag-filter">
              {Object.values(DATA.CATS).map(c=>(
                <button key={c.key} className={"chip"+(cat===c.key?" active":"")} onClick={()=>setCat(c.key)}>
                  <span className="dotmark" style={{ background:c.color }}></span>{c.icon} {c.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn btn-ghost" style={{ flex:1 }} onClick={onClose}>ยกเลิก</button>
          <button className="btn btn-primary" style={{ flex:1.4 }} onClick={save}><Icon n="check" size={17}/> บันทึก</button>
        </div>
      </div>
    </>
  );
}
window.Referrals = Referrals;

Object.assign(window, { Homework, Referrals });
