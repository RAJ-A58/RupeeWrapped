let wrappedData = null;
let currentCard = 0;
let selectedBank = "HDFC Bank";
let autoplayActive = true;
let autoplayTimer = null;
let progressTick = 0;
const AUTO_ADVANCE_MS = 6500;
const TICK_MS = 100;

const CARD_THEMES = [
  "bg-gradient-to-br from-emerald-950 via-slate-900 to-cyan-950",
  "bg-gradient-to-br from-sky-950 via-indigo-950 to-slate-900",
  "bg-gradient-to-br from-amber-950 via-orange-950 to-slate-900",
  "bg-gradient-to-br from-blue-950 via-slate-900 to-indigo-950",
  "bg-gradient-to-br from-rose-950 via-fuchsia-950 to-slate-900",
  "bg-gradient-to-br from-violet-950 via-purple-950 to-slate-900",
  "bg-gradient-to-br from-slate-900 via-zinc-900 to-emerald-950",
  "bg-gradient-to-br from-teal-950 via-emerald-900 to-slate-950"
];

function switchTab(tab) {
  ["demo", "file", "sms"].forEach((t) => {
    document.getElementById(`panel-${t}`).classList.toggle("hidden", t !== tab);
    const btn = document.getElementById(`tab-${t}`);
    btn.className = t === tab
      ? "py-2.5 px-3 rounded-xl text-xs md:text-sm font-semibold bg-emerald-500 text-slate-950 transition"
      : "py-2.5 px-3 rounded-xl text-xs md:text-sm font-semibold text-slate-300 hover:text-white transition";
  });
  setStatus("");
}

function selectBank(bank, btn) {
  selectedBank = bank;
  document.querySelectorAll(".bank-btn").forEach((el) => {
    el.className = "bank-btn py-2 px-3 rounded-xl text-xs font-semibold border border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500";
  });
  btn.className = "bank-btn py-2 px-3 rounded-xl text-xs font-semibold border border-emerald-400 bg-emerald-500/15 text-emerald-200";
}

function updateFileLabel() {
  const f = document.getElementById("file-input").files[0];
  document.getElementById("file-label").innerHTML = f
    ? `Selected: <strong class="text-cyan-300">${escapeHtml(f.name)}</strong>`
    : 'Drop or click to upload a <strong class="text-white">PhonePe / GPay / Bank PDF</strong>, CSV, or AA JSON';
}

function setStatus(msg, isErr = true) {
  const el = document.getElementById("status-msg");
  el.className = `text-center text-xs mt-4 min-h-4 ${isErr ? "text-rose-400" : "text-emerald-300"}`;
  el.textContent = msg;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatINR(num) {
  return "₹" + Number(num || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

async function loadSampleSms() {
  try {
    const res = await fetch("/api/sample-sms");
    const data = await res.json();
    document.getElementById("sms-input").value = data.raw_text || "";
    setStatus("Sample Indian UPI SMS batch loaded — hit Generate!", false);
  } catch {
    setStatus("Could not fetch sample SMS.");
  }
}

async function runDemo() {
  setStatus(`Connecting ${selectedBank} AA sandbox & running ML engine...`, false);
  const res = await fetch("/api/demo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bank_name: selectedBank })
  });
  await handleResponse(res);
}

async function runSms() {
  const raw = document.getElementById("sms-input").value.trim();
  if (!raw) return setStatus("Paste at least one UPI SMS line first.");
  setStatus("Parsing SMS alerts & masking PII locally...", false);
  const res = await fetch("/api/analyze-text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ raw_text: raw })
  });
  await handleResponse(res);
}

async function runFile() {
  const f = document.getElementById("file-input").files[0];
  if (!f) return setStatus("Select a PDF, CSV, or AA JSON file first.");
  setStatus("Extracting statement & running ML + Strands narrator...", false);
  const fd = new FormData();
  fd.append("file", f);
  const res = await fetch("/api/analyze-file", { method: "POST", body: fd });
  await handleResponse(res);
}

async function handleResponse(res) {
  const data = await res.json();
  if (!res.ok) return setStatus(data.detail || "Failed to analyze transactions.");
  wrappedData = data;
  currentCard = 0;
  autoplayActive = true;
  document.getElementById("autoplay-btn").textContent = "Pause";
  document.getElementById("qa-answer").classList.add("hidden");
  document.getElementById("qa-provider").textContent = `via ${data.story.provider_used}`;
  document.getElementById("setup-view").classList.add("hidden");
  document.getElementById("story-view").classList.remove("hidden");
  renderCard();
  startAutoplayLoop();
}

function animateCounter(el, targetValue, prefix = "₹", suffix = "") {
  if (!el) return;
  const duration = 520;
  const start = performance.now();
  function frame(now) {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const val = Math.round(targetValue * eased);
    el.textContent = prefix + val.toLocaleString("en-IN") + suffix;
    if (t < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function renderMonthlyBars(series) {
  if (!series || !series.length) return "";
  const maxVal = Math.max(...series.map((p) => p.total_amount), 1);
  return `
    <div class="mt-5 bg-black/30 rounded-2xl p-3.5 border border-white/10">
      <div class="flex items-end justify-between gap-1 h-24">
        ${series.map((p) => {
          const pct = Math.max(8, Math.round((p.total_amount / maxVal) * 100));
          const barColor = p.is_december ? "bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.6)]" : "bg-white/35";
          return `
            <div class="flex-1 flex flex-col items-center h-full justify-end">
              <div class="w-full rounded-t-md bar-grow ${barColor}" style="height:${pct}%"></div>
              <span class="text-[9px] mt-1 ${p.is_december ? "text-cyan-300 font-bold" : "text-slate-400"}">${p.month.slice(0, 1)}</span>
            </div>`;
        }).join("")}
      </div>
      <p class="text-[10px] text-slate-400 text-center mt-1.5">Jan → Dec 2026 Monthly Spend (Dec highlighted)</p>
    </div>`;
}

function buildSlides(d) {
  const m = d.metrics;
  const s = d.story;
  const anom = m.anomaly;
  const runner = m.runner_up_anomaly;
  const cats = Object.entries(m.category_breakdown || {}).slice(0, 4);
  const maxCat = cats.length ? cats[0][1] : 1;

  return [
    {
      tag: "2026 Money Pulse",
      onRender: () => animateCounter(document.getElementById("pulse-total"), m.total_spent, "₹", ""),
      html: `
        <p class="text-sm text-emerald-300 font-semibold">Total Tracked Flow</p>
        <h2 id="pulse-total" class="text-5xl font-bold mt-2">${formatINR(m.total_spent)}</h2>
        <p class="mt-3 text-slate-200 text-sm leading-relaxed">${escapeHtml(s.pulse_line)}</p>
        <div class="mt-5 grid grid-cols-2 gap-3">
          <div class="bg-black/30 rounded-2xl p-3.5 border border-white/10">
            <p class="text-xs text-slate-300">Transactions</p>
            <p class="text-2xl font-bold mt-1">${m.transaction_count}</p>
            <p class="text-[11px] text-slate-400 mt-0.5">Avg ${formatINR(m.average_tx)} / tx</p>
          </div>
          <div class="bg-black/30 rounded-2xl p-3.5 border border-white/10">
            <p class="text-xs text-slate-300">Zero-Spend Streak</p>
            <p class="text-2xl font-bold mt-1 text-emerald-300">${m.longest_zero_spend_streak_days} days</p>
            <p class="text-[11px] text-slate-400 mt-0.5">${formatINR(m.daily_average)} / day</p>
          </div>
        </div>`
    },
    {
      tag: "December Winter Surge",
      html: `
        <p class="text-sm text-cyan-300 font-semibold">Cold-Wave Spend Index</p>
        <h2 class="text-5xl font-bold mt-2">${m.winter_surge_multiplier.toFixed(1)}x</h2>
        <p class="mt-2.5 text-slate-200 text-sm leading-relaxed">${escapeHtml(s.winter_line)}</p>
        ${renderMonthlyBars(m.monthly_series)}
        <div class="mt-3 grid grid-cols-2 gap-2 text-xs">
          <div class="bg-black/30 rounded-xl p-2.5 border border-white/10 flex justify-between">
            <span class="text-slate-300">Dec Total</span><strong>${formatINR(m.december_total)}</strong>
          </div>
          <div class="bg-black/30 rounded-xl p-2.5 border border-white/10 flex justify-between">
            <span class="text-slate-300">Baseline</span><strong>${formatINR(m.monthly_baseline_avg)}</strong>
          </div>
        </div>`
    },
    {
      tag: "Top Obsessions",
      html: `
        <p class="text-sm text-amber-300 font-semibold">Your 2026 Podium</p>
        <h2 class="text-3xl font-bold mt-1">${escapeHtml(m.top_merchant)}</h2>
        <p class="mt-2 text-slate-200 text-xs leading-relaxed">${escapeHtml(s.obsession_line)}</p>
        <div class="mt-4 space-y-2">
          ${(m.top_merchants || []).map((item, idx) => `
            <div class="flex items-center justify-between bg-black/30 px-3.5 py-2.5 rounded-xl border border-white/10 text-xs">
              <span><strong class="text-amber-300 mr-1.5">#${idx + 1}</strong> ${escapeHtml(item.merchant)} (${item.count}x)</span>
              <strong>${formatINR(item.total_amount)}</strong>
            </div>`).join("")}
        </div>
        <div class="mt-4 space-y-2">
          ${cats.map(([cat, amt]) => `
            <div>
              <div class="flex justify-between text-[11px] mb-1"><span>${escapeHtml(cat)}</span><span>${formatINR(amt)}</span></div>
              <div class="h-1.5 rounded-full bg-white/15 overflow-hidden">
                <div class="h-full rounded-full bg-amber-400" style="width:${Math.max(8, Math.round((amt / maxCat) * 100))}%"></div>
              </div>
            </div>`).join("")}
        </div>`
    },
    {
      tag: "Clockwork Rhythm",
      html: `
        <p class="text-sm text-sky-300 font-semibold">When Your UPI Fires</p>
        <h2 class="text-4xl font-bold mt-1">${m.peak_spend_hour % 12 || 12}:00 ${m.peak_spend_hour < 12 ? "AM" : "PM"}</h2>
        <p class="text-xs text-sky-200 mt-1">Peak Spending Hour · ${m.weekend_spend_share}% spent on weekends</p>
        <div class="mt-5 space-y-2.5">
          ${(m.time_buckets || []).map((b) => `
            <div class="bg-black/30 rounded-xl p-2.5 border border-white/10">
              <div class="flex justify-between text-xs mb-1">
                <span><strong>${escapeHtml(b.label)}</strong> <span class="text-slate-400 text-[10px]">${escapeHtml(b.window)}</span></span>
                <span>${formatINR(b.total_amount)} (${b.share_pct}%)</span>
              </div>
              <div class="h-1.5 rounded-full bg-white/15 overflow-hidden">
                <div class="h-full rounded-full bg-sky-400" style="width:${Math.max(4, b.share_pct)}%"></div>
              </div>
            </div>`).join("")}
        </div>`
    },
    {
      tag: "ML Anomaly Spotlight",
      html: `
        <p class="text-sm text-rose-300 font-semibold">Flagged by scikit-learn IsolationForest</p>
        <h2 class="text-4xl font-bold mt-2">${anom ? formatINR(anom.amount) : "All Calm"}</h2>
        <p class="text-xs text-rose-200 mt-1">${anom ? `${escapeHtml(anom.merchant)} · ${anom.date_label} · ${anom.time_label}` : ""}</p>
        <p class="mt-3 text-slate-200 text-sm leading-relaxed">${escapeHtml(s.anomaly_line)}</p>
        ${anom ? `
          <div class="mt-4 p-3 rounded-2xl bg-black/35 border border-rose-400/25 text-xs space-y-1">
            <div class="flex justify-between text-rose-200"><span>Z-Score Outlier</span><strong>+${anom.z_score}σ</strong></div>
            <p class="text-slate-300">${escapeHtml(anom.reason)}</p>
          </div>` : ""}
        ${runner ? `
          <div class="mt-2.5 p-2.5 rounded-xl bg-black/25 border border-white/10 text-[11px] flex justify-between text-slate-300">
            <span>Runner-up: ${escapeHtml(runner.merchant)} (${runner.date_label})</span>
            <strong>${formatINR(runner.amount)}</strong>
          </div>` : ""}`
    },
    {
      tag: "Jan-1 Trap Simulator",
      html: `
        <p class="text-sm text-violet-300 font-semibold">Toggle Subscriptions to Cancel</p>
        <h2 id="sim-savings" class="text-4xl font-bold mt-1">${formatINR(m.potential_annual_savings)}/yr</h2>
        <p class="text-xs text-violet-200 mt-1">Hygiene Score: <strong>${m.subscription_hygiene_score}/100</strong></p>
        <p class="mt-2 text-slate-200 text-xs leading-relaxed">${escapeHtml(s.subscription_line)}</p>
        <div class="mt-3 space-y-2">
          ${(m.subscriptions || []).length ? m.subscriptions.slice(0, 4).map((sub, idx) => `
            <label class="flex justify-between items-center bg-black/35 px-3 py-2.5 rounded-xl border border-white/15 text-xs cursor-pointer hover:border-violet-300">
              <span class="flex items-center gap-2">
                <input type="checkbox" checked class="sub-toggle accent-violet-400" data-annual="${sub.annual_cost}" onchange="recalcSubSavings()" />
                <span>${escapeHtml(sub.merchant)} <span class="text-[10px] text-slate-400">(Next: ${escapeHtml(sub.next_expected)})</span></span>
              </span>
              <strong>${formatINR(sub.monthly_amount)}/mo</strong>
            </label>`).join("") : `<p class="text-xs text-slate-300">No monthly traps found in this statement.</p>`}
        </div>`
    },
    {
      tag: "Local Privacy & AI Safety",
      html: `
        <p class="text-sm text-emerald-300 font-semibold">Redacted Before Strands Agent</p>
        <h2 class="text-4xl font-bold mt-2">${d.safety.pii_items_redacted} PII Masked</h2>
        <p class="text-xs text-emerald-200 mt-1">
          ${d.safety.suspicious_memos_sanitized} Prompt-Injection Memo(s) Sanitized · 100% Deterministic Math
        </p>
        <div class="mt-4 space-y-2.5 text-xs">
          <div class="p-3 rounded-xl bg-rose-950/40 border border-rose-400/25">
            <p class="text-[10px] uppercase tracking-wider text-rose-300 font-bold mb-1">Raw Note (Stays Local)</p>
            <p class="text-slate-200 font-mono break-all">${escapeHtml(d.safety.sample_before_mask || "No note sample")}</p>
          </div>
          <div class="p-3 rounded-xl bg-emerald-950/50 border border-emerald-400/30">
            <p class="text-[10px] uppercase tracking-wider text-emerald-300 font-bold mb-1">Sanitized Context</p>
            <p class="text-slate-100 font-mono break-all">${escapeHtml(d.safety.sample_redacted_note || "0 raw notes exposed")}</p>
          </div>
        </div>`
    },
    {
      tag: "2026 Money Archetype",
      html: `
        <p class="text-sm text-emerald-300 font-semibold">Your Official Matiks-Style Persona</p>
        <h2 class="text-3xl font-bold mt-2 leading-tight">${escapeHtml(m.archetype_title)}</h2>
        <p class="mt-2.5 text-slate-200 text-sm leading-relaxed">${escapeHtml(s.archetype_roast)}</p>
        <div class="mt-4 grid grid-cols-3 gap-2 text-center">
          <div class="bg-black/30 rounded-xl p-2.5 border border-white/10">
            <p class="text-[10px] text-slate-400">Streak</p>
            <p class="text-base font-bold text-emerald-300">${m.longest_zero_spend_streak_days}d</p>
          </div>
          <div class="bg-black/30 rounded-xl p-2.5 border border-white/10">
            <p class="text-[10px] text-slate-400">Dec Surge</p>
            <p class="text-base font-bold text-cyan-300">${m.winter_surge_multiplier.toFixed(1)}x</p>
          </div>
          <div class="bg-black/30 rounded-xl p-2.5 border border-white/10">
            <p class="text-[10px] text-slate-400">Hygiene</p>
            <p class="text-base font-bold text-amber-300">${m.subscription_hygiene_score}/100</p>
          </div>
        </div>
        <div class="mt-4 p-3.5 rounded-2xl bg-black/35 border border-emerald-400/25 text-xs space-y-1">
          <p class="font-semibold text-emerald-300">2027 Power Move:</p>
          <p class="text-slate-100">${escapeHtml(s.action_tip)}</p>
          <p class="text-[10px] text-slate-400 pt-1">AWS Storage: ${d.stored_in_aws ? "DynamoDB + S3" : "Local Mode"} · Agent: ${escapeHtml(s.provider_used)}</p>
        </div>`
    }
  ];
}

function recalcSubSavings() {
  const checked = Array.from(document.querySelectorAll(".sub-toggle:checked"));
  const total = checked.reduce((acc, el) => acc + Number(el.dataset.annual || 0), 0);
  const el = document.getElementById("sim-savings");
  if (el) el.textContent = `${formatINR(total)}/yr`;
}

function renderCard() {
  const slides = buildSlides(wrappedData);
  const slide = slides[currentCard];
  const cardEl = document.getElementById("story-card");
  cardEl.className = `poster-noise w-full rounded-3xl p-6 md:p-7 shadow-2xl border border-white/15 relative overflow-hidden min-h-[560px] flex flex-col justify-between select-none ${CARD_THEMES[currentCard]}`;

  document.getElementById("card-tag").textContent = slide.tag;
  document.getElementById("pii-badge").textContent = `${wrappedData.safety.pii_items_redacted} PII Masked`;
  document.getElementById("card-counter").textContent = `${currentCard + 1} / ${slides.length}`;
  document.getElementById("bank-footer").textContent = `${wrappedData.bank_label} · 2026`;

  const bodyEl = document.getElementById("card-body");
  bodyEl.classList.remove("card-enter");
  void bodyEl.offsetWidth;
  bodyEl.classList.add("card-enter");
  bodyEl.innerHTML = slide.html;

  if (typeof slide.onRender === "function") slide.onRender();
  progressTick = 0;
  updateProgressBars(slides.length, 0);
}

function updateProgressBars(total, currentPct) {
  const container = document.getElementById("progress-bars");
  let html = "";
  for (let i = 0; i < total; i++) {
    const w = i < currentCard ? 100 : (i === currentCard ? currentPct : 0);
    html += `<div class="h-1.5 rounded-full bg-white/25 overflow-hidden"><div class="h-full bg-white story-progress-fill" style="width:${w}%"></div></div>`;
  }
  container.innerHTML = html;
}

function startAutoplayLoop() {
  clearInterval(autoplayTimer);
  autoplayTimer = setInterval(() => {
    if (!autoplayActive || !wrappedData) return;
    progressTick += TICK_MS;
    const pct = Math.min(100, Math.round((progressTick / AUTO_ADVANCE_MS) * 100));
    updateProgressBars(8, pct);
    if (progressTick >= AUTO_ADVANCE_MS) {
      nextCard();
    }
  }, TICK_MS);
}

function toggleAutoplay() {
  autoplayActive = !autoplayActive;
  document.getElementById("autoplay-btn").textContent = autoplayActive ? "Pause" : "Play";
}

function nextCard() {
  if (!wrappedData) return;
  currentCard = (currentCard + 1) % 8;
  renderCard();
}

function prevCard() {
  if (!wrappedData) return;
  currentCard = (currentCard + 7) % 8;
  renderCard();
}

async function downloadPoster() {
  const wasAuto = autoplayActive;
  autoplayActive = false;
  const canvas = await html2canvas(document.getElementById("story-card"), { backgroundColor: null, scale: 2 });
  const link = document.createElement("a");
  link.download = `rupeewrapped-2026-card-${currentCard + 1}.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
  autoplayActive = wasAuto;
}

async function copyShareSummary() {
  if (!wrappedData) return;
  const m = wrappedData.metrics;
  const text = `My 2026 RupeeWrapped: ${m.archetype_title} | ${formatINR(m.total_spent)} across ${m.transaction_count} UPI moments | ${m.longest_zero_spend_streak_days}-day zero-spend streak | ${m.winter_surge_multiplier.toFixed(1)}x December surge!`;
  try {
    await navigator.clipboard.writeText(text);
    alert("Copied your 2026 Wrapped flex to clipboard!");
  } catch {
    alert(text);
  }
}

async function askPreset(q) {
  document.getElementById("ask-input").value = q;
  await askQuestion();
}

async function askQuestion() {
  if (!wrappedData) return;
  const input = document.getElementById("ask-input");
  const question = input.value.trim();
  if (!question) return;
  const ansEl = document.getElementById("qa-answer");
  ansEl.classList.remove("hidden");
  ansEl.textContent = "Querying verified Wrapped tools...";

  try {
    const res = await fetch("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: wrappedData.session_id, question })
    });
    const data = await res.json();
    ansEl.textContent = res.ok ? data.answer : (data.detail || "Could not answer.");
    if (res.ok) document.getElementById("qa-provider").textContent = `via ${data.provider_used}`;
  } catch {
    ansEl.textContent = "Network error while asking agent.";
  }
}

function resetApp() {
  clearInterval(autoplayTimer);
  document.getElementById("story-view").classList.add("hidden");
  document.getElementById("setup-view").classList.remove("hidden");
  setStatus("");
}

document.addEventListener("keydown", (e) => {
  if (!wrappedData || document.activeElement?.id === "ask-input") return;
  if (e.key === "ArrowRight") nextCard();
  if (e.key === "ArrowLeft") prevCard();
  if (e.key === " ") {
    e.preventDefault();
    toggleAutoplay();
  }
});

const dropZone = document.getElementById("drop-zone");
if (dropZone) {
  dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZone.classList.add("border-cyan-400", "bg-slate-900");
  });
  dropZone.addEventListener("dragleave", () => {
    dropZone.classList.remove("border-cyan-400", "bg-slate-900");
  });
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("border-cyan-400", "bg-slate-900");
    if (e.dataTransfer?.files?.length) {
      document.getElementById("file-input").files = e.dataTransfer.files;
      updateFileLabel();
    }
  });
}
