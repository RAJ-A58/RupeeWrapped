let wrappedData = null;
let currentCard = 0;
let selectedBank = "HDFC Bank";
let autoplayActive = true;
let autoplayTimer = null;
let progressTick = 0;
const AUTO_ADVANCE_MS = 6800;
const TICK_MS = 100;

function switchTab(tab) {
  ["demo", "file", "sms"].forEach((t) => {
    document.getElementById(`panel-${t}`).classList.toggle("hidden", t !== tab);
    document.getElementById(`tab-${t}`).classList.toggle("active", t === tab);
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
    ? `Selected: <strong style="color:#6ee7b7">${escapeHtml(f.name)}</strong>`
    : "Drop or click to upload a <strong>PhonePe / Paytm / Bank PDF</strong>, CSV, or AA JSON";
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

function launchConfetti() {
  const canvas = document.getElementById("confetti-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const colors = ["#f5c451", "#34d399", "#22d3ee", "#fde68a", "#ffffff"];
  const pieces = Array.from({ length: 55 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * 140,
    vx: (Math.random() - 0.5) * 3.5,
    vy: 2.8 + Math.random() * 3.6,
    size: 5 + Math.random() * 5,
    color: colors[Math.floor(Math.random() * colors.length)],
    life: 0
  }));

  function step() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let alive = false;
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.05;
      p.life += 1;
      if (p.y < canvas.height + 20 && p.life < 130) {
        alive = true;
        ctx.globalAlpha = Math.max(0, 1 - p.life / 130);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x, p.y, p.size, p.size * 0.65);
      }
    }
    ctx.globalAlpha = 1;
    if (alive) requestAnimationFrame(step);
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  requestAnimationFrame(step);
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
  setBusy("demo-cta", true, "Decrypting Vault via Strands + ML...", "Approve Consent & Unlock 2026 Money Wrapped →");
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
    setBusy("demo-cta", false, "", "Approve Consent & Unlock 2026 Money Wrapped →");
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
  setBusy("file-cta", true, "Extracting & Generating Wrapped...", "Decrypt Insights & Launch Wrapped →");
  setStatus("Extracting statement & running ML + Strands narrator...", false);
  try {
    const fd = new FormData();
    fd.append("file", f);
    const res = await fetch("/api/analyze-file", { method: "POST", body: fd });
    await handleResponse(res);
  } catch {
    setStatus("Network error while uploading file.");
  } finally {
    setBusy("file-cta", false, "", "Decrypt Insights & Launch Wrapped →");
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
  launchConfetti();
  startAutoplayLoop();
}

function animateCounter(el, targetValue, prefix = "₹", suffix = "") {
  if (!el) return;
  const duration = 560;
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
            <div class="chart-col" title="${p.month}: ${formatINR(p.total_amount)}">
              <div class="chart-bar ${p.is_december ? "dec" : ""}" style="height:${pct}%"></div>
              <span class="chart-lbl ${p.is_december ? "dec" : ""}">${p.month.slice(0, 1)}</span>
            </div>`;
        }).join("")}
      </div>
      <p class="tile-sub" style="text-align:center;margin-top:8px;">Jan → Dec 2026 Monthly Flow (Dec highlighted)</p>
    </div>`;
}

function buildSlides(d) {
  const m = d.metrics;
  const s = d.story;
  const anom = m.anomaly;
  const runner = m.runner_up_anomaly;
  const cats = Object.entries(m.category_breakdown || {}).slice(0, 4);
  const maxCat = cats.length ? cats[0][1] : 1;
  const medals = ["🥇", "🥈", "🥉"];

  return [
    {
      tag: "2026 Money Pulse",
      onRender: () => animateCounter(document.getElementById("pulse-total"), m.total_spent, "₹", ""),
      html: `
        <p class="kicker kicker-emerald">Total Tracked Outflow</p>
        <h2 id="pulse-total" class="big-stat gold-gradient-text">${formatINR(m.total_spent)}</h2>
        <p class="lead-copy">${escapeHtml(s.pulse_line)}</p>
        <div class="stat-grid-2">
          <div class="glass-tile">
            <p class="tile-label">UPI Velocity</p>
            <p class="tile-value">${m.transaction_count} txns</p>
            <p class="tile-sub">Avg ${formatINR(m.average_tx)} / tx</p>
          </div>
          <div class="glass-tile gold-rim">
            <p class="tile-label">Zero-Spend Streak</p>
            <p class="tile-value" style="color:#fde68a">${m.longest_zero_spend_streak_days} days</p>
            <p class="tile-sub">${formatINR(m.daily_average)} / day avg</p>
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
            <span style="color:#cbd5e1">Dec Total</span><strong style="color:#67e8f9">${formatINR(m.december_total)}</strong>
          </div>
          <div class="row-card">
            <span style="color:#cbd5e1">Monthly Avg</span><strong>${formatINR(m.monthly_baseline_avg)}</strong>
          </div>
        </div>`
    },
    {
      tag: "Top Obsessions",
      html: `
        <p class="kicker kicker-gold">Your 2026 Merchant Podium</p>
        <h2 class="med-stat gold-gradient-text">${escapeHtml(m.top_merchant)}</h2>
        <p class="lead-copy" style="font-size:13px;">${escapeHtml(s.obsession_line)}</p>
        <div class="stack-list">
          ${(m.top_merchants || []).map((item, idx) => `
            <div class="row-card">
              <span><span style="margin-right:6px;">${medals[idx] || "#"}</span> <strong>${escapeHtml(item.merchant)}</strong> <span style="color:#94a3b8;">(${item.count}x)</span></span>
              <strong style="color:#fde68a">${formatINR(item.total_amount)}</strong>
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
        <p class="kicker kicker-sky">When Your Wallet Fires</p>
        <h2 class="big-stat" style="font-size:40px;">${m.peak_spend_hour % 12 || 12}:00 ${m.peak_spend_hour < 12 ? "AM" : "PM"}</h2>
        <p class="tile-sub" style="color:#bae6fd;margin-top:4px;">Peak Spending Hour · ${m.weekend_spend_share}% spent on weekends</p>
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
          <div class="glass-tile" style="margin-top:14px;border-color:rgba(251,113,133,0.35);">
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
        <p class="kicker kicker-violet">Reclaim Your 2027 Cashflow</p>
        <h2 id="sim-savings" class="big-stat gold-gradient-text" style="font-size:40px;">${formatINR(m.potential_annual_savings)}/yr</h2>
        <p class="tile-sub" style="color:#ddd6fe;margin-top:4px;">Subscription Hygiene Score: <strong>${m.subscription_hygiene_score}/100</strong></p>
        <p class="lead-copy" style="font-size:13px;">${escapeHtml(s.subscription_line)}</p>
        <div class="stack-list">
          ${(m.subscriptions || []).length ? m.subscriptions.slice(0, 4).map((sub) => `
            <label class="row-card sub-label">
              <span class="sub-left">
                <input type="checkbox" checked class="sub-toggle" data-annual="${sub.annual_cost}" onchange="recalcSubSavings()" />
                <span>${escapeHtml(sub.merchant)} <span style="color:#94a3b8;font-size:10px;">(Next: ${escapeHtml(sub.next_expected)})</span></span>
              </span>
              <strong style="color:#fde68a">${formatINR(sub.monthly_amount)}/mo</strong>
            </label>`).join("") : `<p class="muted-note">No monthly traps found in this statement.</p>`}
        </div>`
    },
    {
      tag: "Local Privacy & AI Safety",
      html: `
        <p class="kicker kicker-emerald">Redacted Before Strands Agent</p>
        <h2 class="big-stat" style="font-size:40px;">${d.safety.pii_items_redacted} PII Masked</h2>
        <p class="tile-sub" style="color:#a7f3d0;margin-top:4px;">
          ${d.safety.suspicious_memos_sanitized} Prompt-Injection Memo(s) Sanitized · Verified Math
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
      tag: "2026 Wealth Card",
      onRender: () => launchConfetti(),
      html: `
        <div class="metal-chip-row">
          <div class="metal-chip"></div>
          <span class="pill pill-gold" style="font-size:10px;">SERIES 2026 · #${escapeHtml(d.session_id.toUpperCase())}</span>
        </div>
        <p class="kicker kicker-emerald">Your Official 2026 Money Persona</p>
        <h2 class="med-stat gold-gradient-text">${escapeHtml(m.archetype_title)}</h2>
        <p class="lead-copy" style="font-size:13px;">${escapeHtml(s.archetype_roast)}</p>
        <div class="stat-grid-3">
          <div class="glass-tile gold-rim" style="text-align:center;padding:10px 8px;">
            <p class="tile-label">Streak</p>
            <p class="tile-value" style="font-size:17px;color:#6ee7b7;">${m.longest_zero_spend_streak_days}d</p>
          </div>
          <div class="glass-tile gold-rim" style="text-align:center;padding:10px 8px;">
            <p class="tile-label">Dec Surge</p>
            <p class="tile-value" style="font-size:17px;color:#67e8f9;">${m.winter_surge_multiplier.toFixed(1)}x</p>
          </div>
          <div class="glass-tile gold-rim" style="text-align:center;padding:10px 8px;">
            <p class="tile-label">Hygiene</p>
            <p class="tile-value" style="font-size:17px;color:#fde68a;">${m.subscription_hygiene_score}/100</p>
          </div>
        </div>
        <div class="glass-tile" style="margin-top:12px;border-color:rgba(245,196,81,0.38);">
          <p style="font-size:11px;font-weight:700;color:#fde68a;text-transform:uppercase;letter-spacing:0.05em;">2027 Power Move</p>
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

function jumpToCard(idx) {
  if (!wrappedData) return;
  currentCard = idx;
  renderCard();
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
    html += `<div class="progress-track" onclick="jumpToCard(${i})" title="Go to card ${i + 1}"><div class="progress-fill" style="width:${w}%"></div></div>`;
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
  canvas.height = 1140;
  const ctx = canvas.getContext("2d");

  const grad = ctx.createLinearGradient(0, 0, 900, 1140);
  grad.addColorStop(0, "#1c1917");
  grad.addColorStop(0.48, "#064e3b");
  grad.addColorStop(1, "#070b14");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 900, 1140);

  // Outer gold wealth card frame
  ctx.strokeStyle = "rgba(245, 196, 81, 0.55)";
  ctx.lineWidth = 4;
  ctx.strokeRect(24, 24, 852, 1092);

  // Subtle watermark rupee
  ctx.fillStyle = "rgba(245, 196, 81, 0.06)";
  ctx.font = "bold 360px sans-serif";
  ctx.fillText("₹", 610, 420);

  // Gold chip badge
  ctx.fillStyle = "#f5c451";
  ctx.fillRect(64, 68, 56, 40);
  ctx.fillStyle = "#06120e";
  ctx.font = "bold 24px sans-serif";
  ctx.fillText("₹", 85, 96);

  ctx.fillStyle = "#fde68a";
  ctx.font = "bold 22px sans-serif";
  ctx.fillText(`RUPEEWRAPPED 2026 · #${wrappedData.session_id.toUpperCase()}`, 140, 96);

  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 52px sans-serif";
  ctx.fillText(m.archetype_title, 64, 188);

  ctx.fillStyle = "#e2e8f0";
  ctx.font = "25px sans-serif";
  wrapCanvasText(ctx, s.archetype_roast, 64, 246, 760, 35);

  const tiles = [
    ["TOTAL TRACKED SPEND", formatINR(m.total_spent), "#6ee7b7"],
    ["ZERO-SPEND STREAK", `${m.longest_zero_spend_streak_days} DAYS`, "#fde68a"],
    ["DECEMBER SURGE", `${m.winter_surge_multiplier.toFixed(1)}x`, "#67e8f9"],
    ["TOP OBSESSION", m.top_merchant, "#f5c451"]
  ];
  tiles.forEach(([lbl, val, col], idx) => {
    const colIdx = idx % 2;
    const rowIdx = Math.floor(idx / 2);
    const x = 64 + colIdx * 395;
    const y = 395 + rowIdx * 200;
    ctx.fillStyle = "rgba(4, 7, 15, 0.55)";
    ctx.fillRect(x, y, 365, 170);
    ctx.strokeStyle = "rgba(245, 196, 81, 0.32)";
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, 365, 170);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "bold 19px sans-serif";
    ctx.fillText(lbl, x + 26, y + 52);
    ctx.fillStyle = col;
    ctx.font = "bold 42px sans-serif";
    ctx.fillText(val, x + 26, y + 118);
  });

  ctx.fillStyle = "rgba(6, 78, 59, 0.55)";
  ctx.fillRect(64, 835, 772, 165);
  ctx.strokeStyle = "rgba(52, 211, 153, 0.4)";
  ctx.strokeRect(64, 835, 772, 165);
  ctx.fillStyle = "#fde68a";
  ctx.font = "bold 20px sans-serif";
  ctx.fillText("2027 POWER MOVE", 92, 882);
  ctx.fillStyle = "#f8fafc";
  ctx.font = "23px sans-serif";
  wrapCanvasText(ctx, s.action_tip, 92, 924, 715, 32);

  ctx.fillStyle = "#94a3b8";
  ctx.font = "19px sans-serif";
  ctx.fillText(`${wrappedData.safety.pii_items_redacted} PII Masked Locally · AWS Strands + DynamoDB/S3`, 64, 1072);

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
