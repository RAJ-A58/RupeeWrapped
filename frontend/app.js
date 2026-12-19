let wrappedData = null;
let currentCard = 0;
let selectedBank = "HDFC Bank";
let autoplayActive = true;
let autoplayTimer = null;
let progressTick = 0;
const AUTO_ADVANCE_MS = 6500;
const TICK_MS = 100;

function switchTab(tab) {
  ["demo", "file", "sms"].forEach((t) => {
    document.getElementById(`panel-${t}`).classList.toggle("hidden", t !== tab);
    const btn = document.getElementById(`tab-${t}`);
    btn.classList.toggle("active", t === tab);
  });
  setStatus("");
}

function selectBank(bank, btn) {
  selectedBank = bank;
  document.querySelectorAll(".bank-btn").forEach((el) => el.classList.remove("active"));
  btn.classList.add("active");
}

function updateFileLabel() {
  const f = document.getElementById("file-input").files[0];
  document.getElementById("file-label").innerHTML = f
    ? `Selected: <strong style="color:#67e8f9">${escapeHtml(f.name)}</strong>`
    : "Drop or click to upload a <strong>PhonePe / GPay / Bank PDF</strong>, CSV, or AA JSON";
}

function setStatus(msg, isErr = true) {
  const el = document.getElementById("status-msg");
  el.className = `status-msg ${isErr ? "status-err" : "status-ok"}`;
  el.textContent = msg;
}

function setBusy(btnId, busy, busyLabel, normalLabel) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  btn.disabled = busy;
  btn.textContent = busy ? busyLabel : normalLabel;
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
  setBusy("demo-cta", true, "Generating Wrapped via Strands + ML...", "Approve Consent & Launch My 2026 Wrapped →");
  setStatus(`Connecting ${selectedBank} AA sandbox & running ML engine...`, false);
  try {
    const res = await fetch("/api/demo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bank_name: selectedBank })
    });
    await handleResponse(res);
  } catch {
    setStatus("Network error while reaching backend.");
  } finally {
    setBusy("demo-cta", false, "", "Approve Consent & Launch My 2026 Wrapped →");
  }
}

async function runSms() {
  const raw = document.getElementById("sms-input").value.trim();
  if (!raw) return setStatus("Paste at least one UPI SMS line first.");
  setBusy("sms-cta", true, "Parsing SMS & Generating Wrapped...", "Generate Wrapped from SMS →");
  setStatus("Parsing SMS alerts & masking PII locally...", false);
  try {
    const res = await fetch("/api/analyze-text", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw_text: raw })
    });
    await handleResponse(res);
  } catch {
    setStatus("Network error while parsing SMS.");
  } finally {
    setBusy("sms-cta", false, "", "Generate Wrapped from SMS →");
  }
}

async function runFile() {
  const f = document.getElementById("file-input").files[0];
  if (!f) return setStatus("Select a PDF, CSV, or AA JSON file first.");
  setBusy("file-cta", true, "Extracting & Generating Wrapped...", "Analyze Statement Securely →");
  setStatus("Extracting statement & running ML + Strands narrator...", false);
  try {
    const fd = new FormData();
    fd.append("file", f);
    const res = await fetch("/api/analyze-file", { method: "POST", body: fd });
    await handleResponse(res);
  } catch {
    setStatus("Network error while uploading file.");
  } finally {
    setBusy("file-cta", false, "", "Analyze Statement Securely →");
  }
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
    <div class="chart-box">
      <div class="chart-bars">
        ${series.map((p) => {
          const pct = Math.max(8, Math.round((p.total_amount / maxVal) * 100));
          return `
            <div class="chart-col">
              <div class="chart-bar ${p.is_december ? "dec" : ""}" style="height:${pct}%"></div>
              <span class="chart-lbl ${p.is_december ? "dec" : ""}">${p.month.slice(0, 1)}</span>
            </div>`;
        }).join("")}
      </div>
      <p class="tile-sub" style="text-align:center;margin-top:8px;">Jan → Dec 2026 Monthly Spend (Dec highlighted)</p>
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
        <p class="kicker kicker-emerald">Total Tracked Flow</p>
        <h2 id="pulse-total" class="big-stat">${formatINR(m.total_spent)}</h2>
        <p class="lead-copy">${escapeHtml(s.pulse_line)}</p>
        <div class="stat-grid-2">
          <div class="glass-tile">
            <p class="tile-label">Transactions</p>
            <p class="tile-value">${m.transaction_count}</p>
            <p class="tile-sub">Avg ${formatINR(m.average_tx)} / tx</p>
          </div>
          <div class="glass-tile">
            <p class="tile-label">Zero-Spend Streak</p>
            <p class="tile-value" style="color:#6ee7b7">${m.longest_zero_spend_streak_days} days</p>
            <p class="tile-sub">${formatINR(m.daily_average)} / day</p>
          </div>
        </div>`
    },
    {
      tag: "December Winter Surge",
      html: `
        <p class="kicker kicker-cyan">Cold-Wave Spend Index</p>
        <h2 class="big-stat">${m.winter_surge_multiplier.toFixed(1)}x</h2>
        <p class="lead-copy">${escapeHtml(s.winter_line)}</p>
        ${renderMonthlyBars(m.monthly_series)}
        <div class="stat-grid-2" style="margin-top:10px;">
          <div class="row-card">
            <span style="color:#cbd5e1">Dec Total</span><strong>${formatINR(m.december_total)}</strong>
          </div>
          <div class="row-card">
            <span style="color:#cbd5e1">Baseline</span><strong>${formatINR(m.monthly_baseline_avg)}</strong>
          </div>
        </div>`
    },
    {
      tag: "Top Obsessions",
      html: `
        <p class="kicker kicker-amber">Your 2026 Podium</p>
        <h2 class="med-stat">${escapeHtml(m.top_merchant)}</h2>
        <p class="lead-copy" style="font-size:13px;">${escapeHtml(s.obsession_line)}</p>
        <div class="stack-list">
          ${(m.top_merchants || []).map((item, idx) => `
            <div class="row-card">
              <span><strong style="color:#fcd34d;margin-right:6px;">#${idx + 1}</strong> ${escapeHtml(item.merchant)} (${item.count}x)</span>
              <strong>${formatINR(item.total_amount)}</strong>
            </div>`).join("")}
        </div>
        <div class="stack-list" style="margin-top:12px;">
          ${cats.map(([cat, amt]) => `
            <div class="meter-wrap">
              <div class="meter-top"><span>${escapeHtml(cat)}</span><span>${formatINR(amt)}</span></div>
              <div class="meter-track">
                <div class="meter-fill" style="width:${Math.max(8, Math.round((amt / maxCat) * 100))}%"></div>
              </div>
            </div>`).join("")}
        </div>`
    },
    {
      tag: "Clockwork Rhythm",
      html: `
        <p class="kicker kicker-sky">When Your UPI Fires</p>
        <h2 class="big-stat" style="font-size:40px;">${m.peak_spend_hour % 12 || 12}:00 ${m.peak_spend_hour < 12 ? "AM" : "PM"}</h2>
        <p class="tile-sub" style="color:#bae6fd;margin-top:4px;">Peak Spending Hour · ${m.weekend_spend_share}% on weekends</p>
        <div class="stack-list">
          ${(m.time_buckets || []).map((b) => `
            <div class="glass-tile" style="padding:10px 12px;">
              <div class="meter-top">
                <span><strong>${escapeHtml(b.label)}</strong> <span style="color:#94a3b8;font-size:10px;">${escapeHtml(b.window)}</span></span>
                <span>${formatINR(b.total_amount)} (${b.share_pct}%)</span>
              </div>
              <div class="meter-track">
                <div class="meter-fill sky" style="width:${Math.max(4, b.share_pct)}%"></div>
              </div>
            </div>`).join("")}
        </div>`
    },
    {
      tag: "ML Anomaly Spotlight",
      html: `
        <p class="kicker kicker-rose">Flagged by scikit-learn IsolationForest</p>
        <h2 class="big-stat" style="font-size:42px;">${anom ? formatINR(anom.amount) : "All Calm"}</h2>
        <p class="tile-sub" style="color:#fecdd3;margin-top:4px;">${anom ? `${escapeHtml(anom.merchant)} · ${anom.date_label} · ${anom.time_label}` : ""}</p>
        <p class="lead-copy">${escapeHtml(s.anomaly_line)}</p>
        ${anom ? `
          <div class="glass-tile" style="margin-top:14px;border-color:rgba(251,113,133,0.3);">
            <div class="meter-top" style="color:#fecdd3;"><span>Z-Score Outlier</span><strong>+${anom.z_score}σ</strong></div>
            <p class="tile-sub" style="color:#e2e8f0;">${escapeHtml(anom.reason)}</p>
          </div>` : ""}
        ${runner ? `
          <div class="row-card" style="margin-top:10px;font-size:11px;color:#cbd5e1;">
            <span>Runner-up: ${escapeHtml(runner.merchant)} (${runner.date_label})</span>
            <strong>${formatINR(runner.amount)}</strong>
          </div>` : ""}`
    },
    {
      tag: "Jan-1 Trap Simulator",
      html: `
        <p class="kicker kicker-violet">Toggle Subscriptions to Cancel</p>
        <h2 id="sim-savings" class="big-stat" style="font-size:40px;">${formatINR(m.potential_annual_savings)}/yr</h2>
        <p class="tile-sub" style="color:#ddd6fe;margin-top:4px;">Hygiene Score: <strong>${m.subscription_hygiene_score}/100</strong></p>
        <p class="lead-copy" style="font-size:13px;">${escapeHtml(s.subscription_line)}</p>
        <div class="stack-list">
          ${(m.subscriptions || []).length ? m.subscriptions.slice(0, 4).map((sub) => `
            <label class="row-card sub-label">
              <span class="sub-left">
                <input type="checkbox" checked class="sub-toggle" data-annual="${sub.annual_cost}" onchange="recalcSubSavings()" />
                <span>${escapeHtml(sub.merchant)} <span style="color:#94a3b8;font-size:10px;">(Next: ${escapeHtml(sub.next_expected)})</span></span>
              </span>
              <strong>${formatINR(sub.monthly_amount)}/mo</strong>
            </label>`).join("") : `<p class="muted-note">No monthly traps found in this statement.</p>`}
        </div>`
    },
    {
      tag: "Local Privacy & AI Safety",
      html: `
        <p class="kicker kicker-emerald">Redacted Before Strands Agent</p>
        <h2 class="big-stat" style="font-size:40px;">${d.safety.pii_items_redacted} PII Masked</h2>
        <p class="tile-sub" style="color:#a7f3d0;margin-top:4px;">
          ${d.safety.suspicious_memos_sanitized} Prompt-Injection Memo(s) Sanitized · Deterministic Math
        </p>
        <div class="stack-list">
          <div class="proof-box proof-raw">
            <p style="font-size:10px;text-transform:uppercase;letter-spacing:0.06em;color:#fda4af;font-weight:700;">Raw Note (Stays Local)</p>
            <p class="mono-snip">${escapeHtml(d.safety.sample_before_mask || "No note sample")}</p>
          </div>
          <div class="proof-box proof-safe">
            <p style="font-size:10px;text-transform:uppercase;letter-spacing:0.06em;color:#6ee7b7;font-weight:700;">Sanitized Context</p>
            <p class="mono-snip">${escapeHtml(d.safety.sample_redacted_note || "0 raw notes exposed")}</p>
          </div>
        </div>`
    },
    {
      tag: "2026 Money Archetype",
      html: `
        <p class="kicker kicker-emerald">Your Official Matiks-Style Persona</p>
        <h2 class="med-stat">${escapeHtml(m.archetype_title)}</h2>
        <p class="lead-copy" style="font-size:13px;">${escapeHtml(s.archetype_roast)}</p>
        <div class="stat-grid-3">
          <div class="glass-tile" style="text-align:center;padding:10px 8px;">
            <p class="tile-label">Streak</p>
            <p class="tile-value" style="font-size:17px;color:#6ee7b7;">${m.longest_zero_spend_streak_days}d</p>
          </div>
          <div class="glass-tile" style="text-align:center;padding:10px 8px;">
            <p class="tile-label">Dec Surge</p>
            <p class="tile-value" style="font-size:17px;color:#67e8f9;">${m.winter_surge_multiplier.toFixed(1)}x</p>
          </div>
          <div class="glass-tile" style="text-align:center;padding:10px 8px;">
            <p class="tile-label">Hygiene</p>
            <p class="tile-value" style="font-size:17px;color:#fcd34d;">${m.subscription_hygiene_score}/100</p>
          </div>
        </div>
        <div class="glass-tile" style="margin-top:12px;border-color:rgba(52,211,153,0.3);">
          <p style="font-size:12px;font-weight:700;color:#6ee7b7;">2027 Power Move</p>
          <p style="font-size:12px;color:#f1f5f9;margin-top:4px;">${escapeHtml(s.action_tip)}</p>
          <p style="font-size:10px;color:#94a3b8;margin-top:8px;">AWS Storage: ${d.stored_in_aws ? "DynamoDB + S3" : "Local Mode"} · Agent: ${escapeHtml(s.provider_used)}</p>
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
  cardEl.className = `story-card theme-${currentCard}`;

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
    html += `<div class="progress-track"><div class="progress-fill" style="width:${w}%"></div></div>`;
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
    if (progressTick >= AUTO_ADVANCE_MS) nextCard();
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

function downloadPoster() {
  if (!wrappedData) return;
  const m = wrappedData.metrics;
  const s = wrappedData.story;
  const canvas = document.createElement("canvas");
  canvas.width = 900;
  canvas.height = 1120;
  const ctx = canvas.getContext("2d");

  const grad = ctx.createLinearGradient(0, 0, 900, 1120);
  grad.addColorStop(0, "#042f2e");
  grad.addColorStop(0.55, "#0f172a");
  grad.addColorStop(1, "#3b0764");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 900, 1120);

  ctx.fillStyle = "rgba(255,255,255,0.06)";
  for (let x = 30; x < 900; x += 40) {
    for (let y = 30; y < 1120; y += 40) {
      ctx.beginPath();
      ctx.arc(x, y, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.fillStyle = "#6ee7b7";
  ctx.font = "bold 24px sans-serif";
  ctx.fillText("RUPEEWRAPPED 2026 · OFFICIAL POSTER", 64, 96);

  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 54px sans-serif";
  ctx.fillText(m.archetype_title, 64, 178);

  ctx.fillStyle = "#cbd5e1";
  ctx.font = "26px sans-serif";
  wrapCanvasText(ctx, s.archetype_roast, 64, 240, 770, 36);

  const tiles = [
    ["TOTAL SPEND", formatINR(m.total_spent), "#6ee7b7"],
    ["ZERO-SPEND STREAK", `${m.longest_zero_spend_streak_days} DAYS`, "#67e8f9"],
    ["DECEMBER SURGE", `${m.winter_surge_multiplier.toFixed(1)}x`, "#fcd34d"],
    ["TOP OBSESSION", m.top_merchant, "#f0abfc"]
  ];
  tiles.forEach(([lbl, val, col], idx) => {
    const colIdx = idx % 2;
    const rowIdx = Math.floor(idx / 2);
    const x = 64 + colIdx * 395;
    const y = 390 + rowIdx * 200;
    ctx.fillStyle = "rgba(0,0,0,0.36)";
    ctx.fillRect(x, y, 365, 170);
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.strokeRect(x, y, 365, 170);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "bold 20px sans-serif";
    ctx.fillText(lbl, x + 26, y + 52);
    ctx.fillStyle = col;
    ctx.font = "bold 44px sans-serif";
    ctx.fillText(val, x + 26, y + 118);
  });

  ctx.fillStyle = "rgba(6, 78, 59, 0.5)";
  ctx.fillRect(64, 830, 772, 160);
  ctx.fillStyle = "#6ee7b7";
  ctx.font = "bold 22px sans-serif";
  ctx.fillText("2027 POWER MOVE", 92, 878);
  ctx.fillStyle = "#f8fafc";
  ctx.font = "24px sans-serif";
  wrapCanvasText(ctx, s.action_tip, 92, 920, 715, 32);

  ctx.fillStyle = "#94a3b8";
  ctx.font = "20px sans-serif";
  ctx.fillText(`${wrappedData.safety.pii_items_redacted} PII Masked Locally · AWS Strands + DynamoDB/S3`, 64, 1065);

  const link = document.createElement("a");
  link.download = `rupeewrapped-2026-${wrappedData.session_id}.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
}

function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = String(text || "").split(" ");
  let line = "";
  let curY = y;
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, curY);
      line = w;
      curY += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, x, curY);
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
    dropZone.classList.add("drag-over");
  });
  dropZone.addEventListener("dragleave", () => {
    dropZone.classList.remove("drag-over");
  });
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("drag-over");
    if (e.dataTransfer?.files?.length) {
      document.getElementById("file-input").files = e.dataTransfer.files;
      updateFileLabel();
    }
  });
}
