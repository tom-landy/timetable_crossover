// ---- Settings: edit these to change the plan ----
const PLAN = {
  days: [
    { day: "Monday", date: "14 Dec 2026" },
    { day: "Tuesday", date: "15 Dec 2026" },
  ],
  sessions: [
    { name: "Session 1", start: "09:00", end: "11:10" },
    { name: "Session 2", start: "11:25", end: "13:35" },
    { name: "Session 3", start: "14:15", end: "16:25" },
  ],
  // For the event, first years follow the 2nd-year timetable:
  // their periods 1+2 -> session 1, 3+5 -> session 2, 6 -> session 3.
  periodToSession: { 1: 0, 2: 0, 3: 1, 4: 1, 5: 1, 6: 2 },
};
// -------------------------------------------------

const mins = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const overlap = (l, s) =>
  Math.max(0, Math.min(mins(l.end), mins(s.end)) - Math.max(mins(l.start), mins(s.start)));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const uniq = a => [...new Set(a)].sort();

// "BUS-ALL-D1A-MO3" -> group "BUS-ALL-D1A", block "D", year 1
function classify(l) {
  const parts = l.code.split("-");
  const kind = parts[0] === "LS" ? "support" : parts[0] === "ENR" ? "enrichment" : "class";
  const seg = parts.find((p, i) => i >= 2 && /^[A-Z]\d[A-Z]$/.test(p));
  let year = seg ? Number(seg[1]) : null;
  const ty = l.title.match(/Year (\d)/);
  if (year === null && ty) year = Number(ty[1]);
  // Level 2 courses are one year, so they count as first years (adult courses excluded).
  const level2 = year === null && kind === "class" && /Level 2/.test(l.title) && !/Adults/.test(l.title);
  if (level2) year = 1;
  // Academic Progression Programme (ACA-PPR) is a one-year programme: counts as first year.
  const app = kind === "class" && year === null && parts[0] === "ACA" && parts[1] === "PPR";
  if (app) year = 1;
  const group = kind === "class" ? parts.slice(0, 3).join("-").replace(/-[A-Z]{2}\d$/, "") : l.code;
  return { kind, year, level2, group, block: seg ? seg[0] : level2 ? "L2" : app ? "APP" : null };
}

// First-year lessons are moved onto the 2nd-year period times.
function moveToSecondYear(l) {
  const m = l.code.match(/-[A-Z]{2}(\d)$/);
  const idx = m ? PLAN.periodToSession[m[1]] : undefined;
  if (l.kind !== "class" || l.year !== 1 || idx === undefined) return l;
  const s = PLAN.sessions[idx];
  return { ...l, origStart: l.start, origEnd: l.end, start: s.start, end: s.end };
}

const slots = PLAN.days.flatMap(d => PLAN.sessions.map((s, i) => ({ ...s, day: d.day, date: d.date, first: i === 0 })));

function render(data) {
  const lessons = data.staff.flatMap(st =>
    st.lessons.map(l => moveToSecondYear({ ...l, ...classify(l), staff: st.code, staffName: st.name })));
  const inSlot = (l, s) => l.day === s.day && overlap(l, s) > 0;
  const noYear = l => l.kind === "class" && l.year === null;
  const unknownIn = () => document.getElementById("showUnknown").checked;
  // A group is a candidate if it is first year (or year unknown and the box is ticked).
  const eligible = l => l.kind === "class" && (l.year === 1 || (unknownIn() && l.year === null));
  // Plan state: groups left out (unticked) and session picks. Kept in memory and mirrored
  // to the page URL (so a link carries the plan) and to localStorage where available.
  const STORE = "plan-v2";
  const state = { out: new Set(), pick: {} };
  (function load() {
    let raw = null;
    const m = location.hash.match(/plan=([^&]+)/);
    try { raw = m ? JSON.parse(decodeURIComponent(m[1])) : JSON.parse(localStorage.getItem(STORE) || "null"); } catch (e) { raw = null; }
    if (raw) { state.out = new Set(raw.out || []); state.pick = raw.pick || {}; }
  })();
  function save() {
    const raw = { out: [...state.out].sort(), pick: state.pick };
    const empty = !raw.out.length && !Object.keys(raw.pick).length;
    try { empty ? localStorage.removeItem(STORE) : localStorage.setItem(STORE, JSON.stringify(raw)); } catch (e) {}
    try { history.replaceState(null, "", empty ? location.pathname : "#plan=" + encodeURIComponent(JSON.stringify(raw))); } catch (e) {}
  }
  const candidate = l => eligible(l) && !state.out.has(l.group);

  // "Like groups": subject from the code prefix, course from the second part of the code.
  const SUBJECTS = { BUS: "Business", ECO: "Economics", LAW: "Law", POL: "Politics", AAT: "Accounting", LHL: "Tutor groups", ACA: "Academic Progression Programme (APP)" };
  const subjectOf = g => SUBJECTS[g.split("-")[0]] || g.split("-")[0];
  const courseKey = g => g.split("-").slice(0, 2).join("-");
  const courseLabel = {};
  lessons.forEach(l => {
    if (l.kind !== "class" || !/^[A-Z]/.test(l.title)) return;
    const t = l.title.replace(/\s+Grp [A-Z]$/, "");
    const k = courseKey(l.group);
    if (!courseLabel[k] || t.length < courseLabel[k].length) courseLabel[k] = t;
  });
  const courseRank = k => (/-ALL$/.test(k) ? "0" : "1") + courseLabel[k];
  const byLike = (a, b) => subjectOf(a).localeCompare(subjectOf(b)) ||
    courseRank(courseKey(a)).localeCompare(courseRank(courseKey(b))) || a.localeCompare(b);
  const key = s => `${s.day}|${s.name}`;
  const short = k => { const [d, n] = k.split("|"); return `${d.slice(0, 3)} ${n.replace("Session ", "S")}`; };
  const slotOf = l => slots.find(s => inSlot(l, s));

  // Each group attends exactly one session. Groups with a lesson in more than one
  // session get the choice that keeps session sizes most even; the page can override it.
  let assign = {}, options = {}, auto = {};
  function computeAssign() {
    options = {};
    lessons.filter(candidate).forEach(l => {
      const s = slotOf(l);
      if (s) (options[l.group] ||= new Set()).add(key(s));
    });
    Object.keys(options).forEach(g => options[g] = slots.map(key).filter(k => options[g].has(k)));
    const fixed = {}, multi = [];
    slots.forEach(s => fixed[key(s)] = 0);
    Object.entries(options).forEach(([g, o]) => o.length === 1 ? fixed[o[0]]++ : multi.push(g));
    multi.sort();
    let best = null, bestScore = Infinity;
    const pick = {}, count = { ...fixed };
    (function walk(i) {
      if (i === multi.length) {
        const score = Object.values(count).reduce((a, c) => a + c * c, 0);
        if (score < bestScore) { bestScore = score; best = { ...pick }; }
        return;
      }
      for (const k of options[multi[i]]) { pick[multi[i]] = k; count[k]++; walk(i + 1); count[k]--; }
    })(0);
    auto = {};
    Object.entries(options).forEach(([g, o]) => auto[g] = o.length === 1 ? o[0] : best[g]);
    assign = { ...auto };
    Object.entries(state.pick).forEach(([g, k]) => { if (options[g]?.includes(k)) assign[g] = k; });
  }
  function setChoice(g, k) {
    if (k === auto[g]) delete state.pick[g]; else state.pick[g] = k;
    save(); draw();
  }
  // A lesson is "pulled" if its group attends the session that lesson falls in.
  const pulled = l => candidate(l) && slotOf(l) && assign[l.group] === key(slotOf(l));

  // Per staff member per slot: free / released / part released / still teaching
  function staffState(code, s) {
    const hits = lessons.filter(l => l.staff === code && inSlot(l, s));
    const p = hits.filter(pulled), rest = hits.filter(l => !pulled(l));
    const state = !hits.length ? "free" : !rest.length ? "released" : p.length ? "part" : "teaching";
    return { state, hits, p, rest };
  }

  document.getElementById("sub").textContent =
    `${PLAN.days.map(d => `${d.day} ${d.date}`).join(" and ")}. ` +
    `Built from ${data.staff.length} staff timetables (${data.staff.map(s => s.code).join(", ")}).`;

  const head = (extra = "") => `<thead>
    <tr class="days"><th></th>${PLAN.days.map(d => `<th colspan="${PLAN.sessions.length}">${d.day} ${d.date}</th>`).join("")}${extra ? "<th></th>" : ""}</tr>
    <tr><th></th>${slots.map(s => `<th class="${s.first ? "daystart" : ""}">${s.name}<span class="time">${s.start}–${s.end}</span></th>`).join("")}${extra}</tr>
  </thead>`;

  // Merge back-to-back lessons of the same class, teacher and room into one box.
  const boxes = (hits, s, clsFn, showTitle, minsLabel = "would be missed") => {
    const merged = {};
    hits.forEach(l => {
      const k = `${l.group}|${l.staff}|${l.room}`;
      const m = merged[k] ||= { ...l, ov: 0, n: 0, orig: null };
      if (l.start < m.start) m.start = l.start;
      if (l.end > m.end) m.end = l.end;
      m.ov += overlap(l, s); m.n += 1;
      if (l.origStart) (m.orig ||= []).push(`${l.origStart}–${l.origEnd}`);
    });
    const full = mins(s.end) - mins(s.start);
    return Object.values(merged).map(m => {
      const was = m.orig ? `<span class="mins">Normally ${m.orig.sort().join(" + ")}</span>` : "";
      const part = m.ov < full ? `<span class="mins">${m.ov} of ${full} min ${minsLabel}</span>` : "";
      const name = m.n > 1 ? `${m.group} (${m.n} lessons)` : m.code;
      const cls = clsFn(m);
      return `<div class="lesson ${cls}"><b>${esc(name)}</b>${cls === "out" ? `<span class="outtag">Class taken out</span>` : cls === "stay" ? `<span class="staytag">Stays in lesson</span>` : ""}${esc(m.start)}–${esc(m.end)} · ${esc(m.staff)}${was}${part}` +
        (showTitle ? `<div>${esc(m.title)}</div>` : "") + `</div>`;
    }).join("");
  };

  const choice = g => `<select class="choice" data-g="${esc(g)}" title="This group could attend any of these sessions">${options[g].map(k =>
    `<option value="${esc(k)}" ${assign[g] === k ? "selected" : ""}>${short(k)}${auto[g] === k ? " (suggested)" : ""}</option>`).join("")}</select>`;

  // Simple view: one block per day, a column per session, a plain list of groups.
  function drawDays() {
    document.getElementById("days").innerHTML = PLAN.days.map(d => `
      <section class="day">
        <h2>${d.day} <span>${d.date}</span></h2>
        <div class="sessions">${PLAN.sessions.map(se => {
          const s = { ...se, day: d.day };
          const seen = {};
          lessons.filter(l => pulled(l) && inSlot(l, s)).forEach(l => {
            const r = (seen[l.group] ||= { group: l.group, title: l.title, staff: new Set(), times: [] });
            r.staff.add(l.staff);
            r.times.push(`${l.origStart || l.start}–${l.origEnd || l.end}`);
          });
          const rows = Object.values(seen).sort((a, b) => byLike(a.group, b.group));
          return `<div class="session">
            <div class="shead"><b>${se.name}</b><span>${se.start}–${se.end}</span></div>
            <div class="count">${rows.length} group${rows.length === 1 ? "" : "s"}</div>
            <ul>${rows.map(r => `<li>
              <div class="grp">${esc(r.group)}${options[r.group].length > 1 ? choice(r.group) : ""}</div>
              <div class="meta"><span>${esc(courseLabel[courseKey(r.group)] || r.title)}</span><span class="who">${[...r.staff].sort().map(esc).join(", ")}</span></div>
              <div class="times">Usual lesson: ${uniq(r.times).map(esc).join(" and ")}</div>
            </li>`).join("") || `<li class="empty">No first-year groups</li>`}</ul>
          </div>`;
        }).join("")}</div>
      </section>`).join("");
  }

  const openSubj = new Set();
  // Checklist of every first-year group, grouped by subject then course; subjects fold open.
  function drawPicker() {
    const all = {};
    lessons.filter(l => eligible(l) && slotOf(l)).forEach(l => (all[l.group] ||= new Set()).add(l.staff));
    const names = Object.keys(all).sort(byLike);
    const on = names.filter(g => !state.out.has(g)).length;
    document.getElementById("pickcount").textContent = `${on} of ${names.length} taking part`;
    document.getElementById("tickall").hidden = on === names.length;
    let html = "", subj = null, course = null;
    names.forEach(g => {
      if (subjectOf(g) !== subj) {
        if (subj) html += `</div></details>`;
        subj = subjectOf(g); course = null;
        const inSubj = names.filter(n => subjectOf(n) === subj);
        const nOn = inSubj.filter(n => !state.out.has(n)).length;
        html += `<details class="psubj" data-subj="${esc(subj)}" ${openSubj.has(subj) ? "open" : ""}><summary>
          <input type="checkbox" data-subj="${esc(subj)}" data-part="${nOn > 0 && nOn < inSubj.length}" ${nOn === inSubj.length ? "checked" : ""}>
          <span class="sname">${esc(subj)}</span><span class="scount">${nOn} of ${inSubj.length}</span></summary><div class="pbody">`;
      }
      if (courseKey(g) !== course) {
        course = courseKey(g);
        html += `<div class="pcourse">${esc(courseLabel[course] || course)}</div>`;
      }
      const off = state.out.has(g);
      html += `<label class="pick ${off ? "off" : ""}"><input type="checkbox" data-g="${esc(g)}" ${off ? "" : "checked"}>
        <b>${esc(g)}</b><small>${[...all[g]].sort().map(esc).join(", ")}</small></label>`;
    });
    if (subj) html += `</div></details>`;
    const box = document.getElementById("picker");
    box.innerHTML = html;
    box.querySelectorAll("details.psubj").forEach(d => d.ontoggle = () =>
      d.open ? openSubj.add(d.dataset.subj) : openSubj.delete(d.dataset.subj));
    // Ticking a subject should not also open/close it.
    box.querySelectorAll("summary input").forEach(el => el.onclick = e => e.stopPropagation());
    box.querySelectorAll("input[data-g]").forEach(el => el.onchange = () => {
      el.checked ? state.out.delete(el.dataset.g) : state.out.add(el.dataset.g);
      save(); draw();
    });
    box.querySelectorAll("input[data-subj]").forEach(el => el.indeterminate = el.dataset.part === "true");
    box.querySelectorAll("input[data-subj]").forEach(el => el.onchange = () => {
      const tickAll = el.dataset.part === "true" || el.checked;
      names.filter(n => subjectOf(n) === el.dataset.subj).forEach(n => tickAll ? state.out.delete(n) : state.out.add(n));
      save(); draw();
    });
  }

  function draw() {
    drawPicker();
    computeAssign();
    drawDays();
    const left = [...state.out].sort(byLike);
    document.getElementById("leftout").innerHTML = left.length
      ? `<b>Left out:</b> ${left.map(esc).join(", ")}` : "";
    document.querySelectorAll("select.choice").forEach(el => el.onchange = () => setChoice(el.dataset.g, el.value));
    const changed = Object.keys(options).filter(g => assign[g] !== auto[g]);
    document.getElementById("copylink").hidden = !left.length && !changed.length;
    document.getElementById("reset").hidden = !changed.length;
    // Summary cards
    document.getElementById("summary").innerHTML = slots.map(s => {
      const p = lessons.filter(l => pulled(l) && inSlot(l, s));
      const groups = uniq(p.map(l => l.group));
      const blocks = uniq(p.map(l => l.block).filter(Boolean));
      const st = data.staff.map(x => ({ code: x.code, ...staffState(x.code, s) }));
      const released = st.filter(x => x.state === "released").map(x => x.code);
      const part = st.filter(x => x.state === "part").map(x => x.code);
      const free = st.filter(x => x.state === "free").map(x => x.code);
      const line = (label, list) => `<div class="line"><span>${label}</span> ${list.length ? list.map(esc).join(", ") : "none"}</div>`;
      return `<div class="card">
        <div class="when">${s.day} · ${s.name}</div>
        <div class="time">${s.start}–${s.end}</div>
        <div class="big">${groups.length} <small>classes taken out</small></div>
        <div class="blocks">${blocks.map(b => `<span class="chip">${b === "L2" ? "Level 2" : b === "APP" ? "APP" : "Block " + b}</span>`).join("")}</div>
        ${line("Teachers released:", released)}
        ${part.length ? line("Part released:", part) : ""}
        ${line("Free anyway:", free)}
      </div>`;
    }).join("");

    // Class table
    const onlyHit = document.getElementById("onlyClash").checked;
    const pool = lessons.filter(candidate);
    let groups = uniq(pool.map(l => l.group)).sort(byLike);
    if (onlyHit) groups = groups.filter(g => options[g]);
    const rows = groups.map(g => {
      const gl = pool.filter(l => l.group === g);
      return `<tr><th>${esc(g)}<small>${esc(gl[0].title)}</small></th>${slots.map(s => {
        const hits = gl.filter(l => inSlot(l, s));
        return `<td class="cell ${s.first ? "daystart" : ""} ${hits.length ? "" : "none"}">${hits.length ? boxes(hits, s, l => !pulled(l) ? "stay" : noYear(l) ? "unk" : "", false) : ""}</td>`;
      }).join("")}<td class="num">${options[g] ? short(assign[g]) : "–"}</td></tr>`;
    });
    document.getElementById("classes").innerHTML = head(`<th class="num">Attends</th>`) +
      `<tbody>${rows.join("") || `<tr><td colspan="${slots.length + 2}">No classes match.</td></tr>`}</tbody>`;

    // Staff table
    const label = { free: "Free anyway", released: "Released", part: "Part released", teaching: "Still teaching" };
    document.getElementById("staff").innerHTML = head() + "<tbody>" + data.staff.map(x =>
      `<tr><th>${esc(x.code)}<small>${esc(x.name)}</small></th>${slots.map(s => {
        const r = staffState(x.code, s);
        const body = r.state === "free" ? "" :
          boxes(r.hits, s, l => pulled(l) ? "out" : "", true, "of session");
        return `<td class="cell st-${r.state} ${s.first ? "daystart" : ""}"><div class="state">${label[r.state]}</div>${body}</td>`;
      }).join("")}</tr>`).join("") + "</tbody>";

    // Lessons with no year in the code
    const unk = slots.flatMap(s => lessons.filter(l => l.year === null && inSlot(l, s)).map(l => ({ s, l })));
    document.getElementById("unknown").innerHTML =
      `<thead><tr><th>Day</th><th>Session</th><th>Code</th><th>What</th><th>Time</th><th>Staff</th><th>Type</th></tr></thead><tbody>` +
      unk.map(({ s, l }) => `<tr><td>${s.day}</td><td>${s.name}</td><td>${esc(l.code)}</td><td>${esc(l.title)}</td>
        <td>${l.start}–${l.end}</td><td>${esc(l.staff)}</td><td>${l.kind}</td></tr>`).join("") +
      "</tbody>";
  }

  document.getElementById("onlyClash").onchange = draw;
  document.getElementById("showUnknown").onchange = draw;
  document.getElementById("tickall").onclick = () => { state.out.clear(); save(); draw(); };
  document.getElementById("reset").onclick = () => { state.pick = {}; save(); draw(); };
  document.getElementById("copylink").onclick = async e => {
    try { await navigator.clipboard.writeText(location.href); e.target.textContent = "Link copied"; }
    catch (err) { prompt("Copy this link:", location.href); }
    setTimeout(() => e.target.textContent = "Copy link to this plan", 2000);
  };
  draw();

  document.getElementById("foot").textContent =
    "Timetables repeat weekly. Lesson data parsed from the Civica staff timetable PDFs. " +
    "Year is read from the class code (e.g. D1A = first year, C2A = second year). " +
    "Only classes taught by the staff listed above are included.";
}

fetch("data.json").then(r => r.json()).then(render).catch(e => {
  document.querySelector("main").innerHTML = `<p>Could not load data.json: ${esc(e.message)}</p>`;
});
