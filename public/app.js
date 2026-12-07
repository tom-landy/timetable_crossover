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
};
// -------------------------------------------------

const mins = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const overlap = (l, s) =>
  Math.max(0, Math.min(mins(l.end), mins(s.end)) - Math.max(mins(l.start), mins(s.start)));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// "BUS-ALL-D1A-MO3" -> group "BUS-ALL-D1A", block "D", year 1
function classify(l) {
  const parts = l.code.split("-");
  const kind = parts[0] === "LS" ? "support" : parts[0] === "ENR" ? "enrichment" : "class";
  const seg = parts.find((p, i) => i >= 2 && /^[A-Z]\d[A-Z]$/.test(p));
  let year = seg ? Number(seg[1]) : null;
  const ty = l.title.match(/Year (\d)/);
  if (year === null && ty) year = Number(ty[1]);
  const group = kind === "class"
    ? parts.slice(0, 3).join("-").replace(/-[A-Z]{2}\d$/, "")
    : l.code;
  return { kind, year, group, block: seg ? seg[0] : null };
}

const slots = PLAN.days.flatMap(d => PLAN.sessions.map((s, i) => ({ ...s, day: d.day, date: d.date, first: i === 0 })));

function render(data) {
  const lessons = data.staff.flatMap(st =>
    st.lessons.map(l => ({ ...l, ...classify(l), staff: st.code, staffName: st.name })));
  const inSlot = (l, s) => l.day === s.day && overlap(l, s) > 0;
  const isY1 = l => l.kind === "class" && l.year === 1;
  const noYear = l => l.kind === "class" && l.year === null;

  document.getElementById("sub").textContent =
    `${PLAN.days.map(d => `${d.day} ${d.date}`).join(" and ")}. ` +
    `Built from ${data.staff.length} staff timetables (${data.staff.map(s => s.code).join(", ")}).`;

  // Summary cards
  document.getElementById("summary").innerHTML = slots.map(s => {
    const y1 = lessons.filter(l => isY1(l) && inSlot(l, s));
    const groups = [...new Set(y1.map(l => l.group))];
    const blocks = [...new Set(y1.map(l => l.block).filter(Boolean))].sort();
    const busy = new Set(lessons.filter(l => inSlot(l, s)).map(l => l.staff));
    return `<div class="card">
      <div class="when">${s.day} · ${s.name}</div>
      <div class="time">${s.start}–${s.end}</div>
      <div class="big">${groups.length} <small>first-year classes busy</small></div>
      <div class="blocks">${blocks.map(b => `<span class="chip">Block ${b}</span>`).join("")}</div>
      <div class="time" style="margin-top:6px">${data.staff.length - busy.size} of ${data.staff.length} staff free</div>
    </div>`;
  }).join("");

  const head = () => `<thead>
    <tr class="days"><th></th>${PLAN.days.map(d => `<th colspan="${PLAN.sessions.length}">${d.day} ${d.date}</th>`).join("")}</tr>
    <tr><th></th>${slots.map(s => `<th class="${s.first ? "daystart" : ""}">${s.name}<span class="time">${s.start}–${s.end}</span></th>`).join("")}</tr>
  </thead>`;

  // Merge back-to-back lessons of the same class, teacher and room into one box.
  const boxes = (hits, s, clsFn, showTitle) => {
    const merged = {};
    hits.forEach(l => {
      const k = `${l.group}|${l.staff}|${l.room}`;
      const m = merged[k] ||= { ...l, ov: 0, n: 0 };
      if (l.start < m.start) m.start = l.start;
      if (l.end > m.end) m.end = l.end;
      m.ov += overlap(l, s); m.n += 1;
    });
    const full = mins(s.end) - mins(s.start);
    return Object.values(merged).map(m => {
      const part = m.ov < full ? `<span class="mins">${m.ov} of ${full} min in lesson</span>` : "";
      const name = m.n > 1 ? `${m.group} (${m.n} lessons)` : m.code;
      return `<div class="lesson ${clsFn(m)}"><b>${esc(name)}</b>${esc(m.start)}–${esc(m.end)} · ${esc(m.room)} · ${esc(m.staff)}${part}` +
        (showTitle ? `<div>${esc(m.title)}</div>` : "") + `</div>`;
    }).join("");
  };

  // Class table
  function drawClasses() {
    const onlyClash = document.getElementById("onlyClash").checked;
    const showUnknown = document.getElementById("showUnknown").checked;
    const pool = lessons.filter(l => isY1(l) || (showUnknown && noYear(l)));
    let groups = [...new Set(pool.map(l => l.group))].sort();
    if (onlyClash) groups = groups.filter(g => pool.some(l => l.group === g && slots.some(s => inSlot(l, s))));
    const rows = groups.map(g => {
      const gl = pool.filter(l => l.group === g);
      const title = gl[0].title;
      return `<tr><th>${esc(g)}<small>${esc(title)}</small></th>${slots.map(s => {
        const hits = gl.filter(l => inSlot(l, s));
        return `<td class="cell ${s.first ? "daystart" : ""} ${hits.length ? "" : "free"}">${hits.length ? boxes(hits, s, l => noYear(l) ? "other" : "", false) : "No lesson"}</td>`;
      }).join("")}</tr>`;
    });
    document.getElementById("classes").innerHTML = head() +
      `<tbody>${rows.join("") || `<tr><td colspan="${slots.length + 1}">No classes match.</td></tr>`}</tbody>`;
  }
  document.getElementById("onlyClash").onchange = drawClasses;
  document.getElementById("showUnknown").onchange = drawClasses;
  drawClasses();

  // Staff table
  document.getElementById("staff").innerHTML = head() + "<tbody>" + data.staff.map(st => {
    const sl = lessons.filter(l => l.staff === st.code);
    return `<tr><th>${esc(st.code)}<small>${esc(st.name)}</small></th>${slots.map(s => {
      const hits = sl.filter(l => inSlot(l, s));
      if (!hits.length) return `<td class="cell free ${s.first ? "daystart" : ""}">Free</td>`;
      return `<td class="cell ${s.first ? "daystart" : ""}">${boxes(hits, s, l => isY1(l) ? "" : "other", true)}</td>`;
    }).join("")}</tr>`;
  }).join("") + "</tbody>";

  // Unknown-year lessons
  const unk = slots.flatMap(s => lessons.filter(l => !isY1(l) && l.year === null && inSlot(l, s)).map(l => ({ s, l })));
  document.getElementById("unknown").innerHTML =
    `<thead><tr><th>Day</th><th>Session</th><th>Code</th><th>What</th><th>Time</th><th>Room</th><th>Staff</th><th>Type</th></tr></thead><tbody>` +
    unk.map(({ s, l }) => `<tr><td>${s.day}</td><td>${s.name}</td><td>${esc(l.code)}</td><td>${esc(l.title)}</td>
      <td>${l.start}–${l.end}</td><td>${esc(l.room)}</td><td>${esc(l.staff)}</td><td>${l.kind}</td></tr>`).join("") +
    "</tbody>";

  document.getElementById("foot").textContent =
    "Timetables repeat weekly. Lesson data parsed from the Civica staff timetable PDFs. " +
    "Year is read from the class code (e.g. D1A = first year, C2A = second year).";
}

fetch("data.json").then(r => r.json()).then(render).catch(e => {
  document.querySelector("main").innerHTML = `<p>Could not load data.json: ${esc(e.message)}</p>`;
});
