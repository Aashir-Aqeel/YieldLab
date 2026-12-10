'use strict';
/* YieldLab front end: collects inputs, calls the Flask engine, renders what it returns.
   No calculation of the YTM happens here; every number comes from POST /api/calculate.
   Internal names keep the technical terms (bisection / newton_raphson); the page shows plain English. */

const API_URL = '/api/calculate';
const SAMPLE = { face_value: 1000, market_price: 950, coupon_rate: 8, years: 5, frequency: 2 };
const FIELDS = ['face_value', 'market_price', 'coupon_rate', 'years', 'frequency'];
const C = { bis: '#4361EE', nr: '#7950F2', cyan: '#22D3EE', green: '#16A34A', navy: '#101B35', muted: '#718096', grid: '#EEF1F8', amber: '#F59E0B' };
const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;

const FREQ_TEXT = { 1: 'Once a year', 2: 'Twice a year', 4: 'Four times a year' };
const PERIOD_TEXT = { 1: 'year', 2: '6 months', 4: '3 months' };
const NAME = { bisection: 'Method 1 (Step-by-Step)', newton_raphson: 'Method 2 (Smart Calculation)' };
const DIRECTION_LABEL = 'Calculation direction';

/* ---------- friendly messages ---------- */
const MSG = {
  generic: "We couldn't calculate the return with these values. Please check your bond information.",
  method: "This calculation method couldn't find a reliable answer. Please try again with different values.",
  network: "We couldn't reach the calculator. Please make sure YieldLab is running (python app.py) and try again.",
  server: 'Something went wrong while calculating. Please check your bond information and try again.',
};
const FIELD_MSG = {
  face_value: { missing: 'Please enter the original bond value.', invalid: 'Please enter an amount greater than 0.' },
  market_price: { missing: 'Please enter the current bond price.', invalid: 'Please enter an amount greater than 0.' },
  coupon_rate: { missing: 'Please enter the annual interest rate (use 0 if the bond pays no interest).', invalid: 'Please enter an interest rate between 0% and 100%.' },
  years: { missing: 'Please enter how many years are left until the bond ends.', invalid: 'Please enter a number of years between 0.25 and 50.' },
  frequency: { missing: 'Please select how often your bond pays interest.', invalid: 'Please select how often your bond pays interest.' },
};
const WHOLE_PERIODS_MSG = "These years don't match the payment schedule. For example, use 2.5 years with twice-a-year payments, or whole years with once-a-year payments.";

// Map the engine's technical failure messages to plain English (the originals stay in "Explore the Mathematics").
const friendlyFailure = m => (/interval|sign change/i.test(m.message) ? MSG.generic : MSG.method);

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const form = $('#bond-form');
const state = { result: null, history: [], tab: 'bisection', charts: {} };

/* ---------- formatting ---------- */
const num = (x, d = 2) => x == null ? '–' : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (x, d = 4) => x == null ? '–' : `${x.toFixed(d)}%`;
const sci = (x, d = 2) => x == null ? '–' : x === 0 ? '0' : x.toExponential(d);
const dec = (x, d = 10) => x == null ? '–' : x.toFixed(d);
const fval = x => Math.abs(x) >= 1e-3 || x === 0 ? x.toFixed(6) : x.toExponential(3);
const smallPct = x => (x >= 1e-4 ? `${x.toFixed(6)}%` : `${x.toExponential(2)}%`);
const diffText = x => (x < 0.01 ? x.toFixed(8) : x.toFixed(4));
const years = y => `${y} year${y === 1 ? '' : 's'}`;
const steps = k => `${k} step${k === 1 ? '' : 's'}`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const set = (key, html) => { const el = $(`[data-k="${key}"]`); if (el) el.innerHTML = html; };
const icons = () => window.lucide?.createIcons();

/* ---------- validation ---------- */
function setFieldError(name, msg) {
  const field = form.elements[name]?.closest('.field');
  if (!field) return;
  field.classList.toggle('invalid', !!msg);
  $('.field-error', field).textContent = msg || '';
}
function clearErrors() { FIELDS.forEach(f => setFieldError(f, '')); hideAlert(); }
function showAlert(msg) { const a = $('#form-alert'); a.textContent = msg; a.hidden = false; }
function hideAlert() { $('#form-alert').hidden = true; }

function validate() {
  clearErrors();
  let ok = true;
  for (const f of FIELDS) {
    const el = form.elements[f];
    if (!el.checkValidity()) {
      setFieldError(f, el.validity.valueMissing ? FIELD_MSG[f].missing : FIELD_MSG[f].invalid);
      ok = false;
    }
  }
  if (ok) {
    const n = Number(form.elements.years.value) * Number(form.elements.frequency.value);
    if (Math.abs(n - Math.round(n)) > 1e-9) { setFieldError('years', WHOLE_PERIODS_MSG); ok = false; }
  }
  return ok;
}
const readInputs = () => Object.fromEntries(FIELDS.map(f => [f, Number(form.elements[f].value)]));
const fillForm = inputs => { FIELDS.forEach(f => { form.elements[f].value = inputs[f]; }); clearErrors(); };

// Turn an API error into a plain-English message for the right field.
function friendlyApiError(status, error = {}) {
  const field = FIELD_MSG[error.field] ? error.field : null;
  if (!field) return { field: null, message: status >= 500 ? MSG.server : MSG.generic };
  if (field === 'years' && /whole number/i.test(error.message || '')) return { field, message: WHOLE_PERIODS_MSG };
  return { field, message: FIELD_MSG[field].invalid };
}

/* ---------- API call ---------- */
async function calculate(inputs) {
  const btn = $('#calc-btn');
  btn.disabled = true; btn.classList.add('loading'); $('.btn-label', btn).textContent = 'Calculating…';
  hideAlert();
  try {
    let res;
    try {
      res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(inputs) });
    } catch {
      throw new Error(MSG.network);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const { field, message } = friendlyApiError(res.status, data.error);
      throw Object.assign(new Error(message), { field });
    }
    state.result = data;
    state.history.unshift({ time: new Date(), inputs, data });
    render(data);
    renderHistory();
    const ok = data.bisection.converged && data.newton_raphson.converged;
    toast(ok ? 'Done! Your expected return is ready.' : 'Calculation finished, but one method had a problem.');
    $('#results').scrollIntoView({ behavior: REDUCED_MOTION ? 'auto' : 'smooth' });
  } catch (err) {
    if (err.field) setFieldError(err.field, err.message);
    else showAlert(err.message);
  } finally {
    btn.disabled = false; btn.classList.remove('loading'); $('.btn-label', btn).textContent = 'Calculate My Return';
  }
}

/* ---------- results dashboard ---------- */
const bestOf = d => (d.newton_raphson.converged ? d.newton_raphson : d.bisection.converged ? d.bisection : null);

function render(d) {
  const { bond, bisection: b, newton_raphson: n } = d;
  $('#results-empty').hidden = true;
  $('#results-body').hidden = false;
  $('#compare-empty').hidden = true;
  $('#compare-content').hidden = false;
  $('#csv-btn').disabled = false;

  // restart the subtle entrance animation
  $$('#status-banner, .summary-panel, .cards .card, .stat').forEach((el, i) => {
    el.classList.remove('reveal'); void el.offsetWidth;
    el.style.setProperty('--d', `${(i % 4) * 0.07}s`); el.classList.add('reveal');
  });

  renderBanner(b, n);
  renderSummary(bond, bestOf(d));
  renderMethodCard('bis', b);
  renderMethodCard('nr', n);
  renderComparison(d);
  renderTechnical(d);
  renderCharts(d);
  renderIterTable();
  icons();
}

function renderBanner(b, n) {
  const el = $('#status-banner');
  let cls, icon, msg;
  if (b.converged && n.converged) {
    cls = 'ok'; icon = 'check-circle-2';
    msg = `Calculation complete. Both methods agree: your expected annual return is about <strong>${pct(n.annual_ytm, 2)}</strong>.`;
  } else if (b.converged || n.converged) {
    cls = 'warn'; icon = 'alert-triangle';
    const [ok, bad] = b.converged ? [b, n] : [n, b];
    msg = `${ok === b ? NAME.bisection : NAME.newton_raphson} found an expected annual return of <strong>${pct(ok.annual_ytm, 2)}</strong>. ${bad === b ? NAME.bisection : NAME.newton_raphson}: ${friendlyFailure(bad)}`;
  } else {
    cls = 'err'; icon = 'x-circle';
    msg = MSG.generic;
  }
  el.className = `banner ${cls}`;
  el.innerHTML = `<i data-lucide="${icon}"></i><div>${msg}</div>`;
}

function renderSummary(bond, best) {
  const big = $('[data-k="sum-ytm"]');
  if (best) countUp(big, best.annual_ytm, x => `${x.toFixed(2)}%`, '<small> per year</small>');
  else big.textContent = '–';
  set('sum-text', best
    ? `If you buy this bond for <strong>${num(bond.market_price)}</strong> today and keep it until it ends in ${years(bond.years)}, you can expect to earn about <strong>${pct(best.annual_ytm, 2)} per year</strong>.`
    : MSG.generic);
  set('sum-pay', num(bond.market_price));
  set('sum-interest', bond.coupon_payment > 0
    ? `${num(bond.coupon_payment)}<span>${FREQ_TEXT[bond.frequency].toLowerCase()}</span>`
    : 'None<span>this bond pays no interest</span>');
  set('sum-back', `${num(bond.face_value)}<span>in ${years(bond.years)}</span>`);
  set('sum-period', best ? `${pct(best.periodic_yield_percent, 4)}<span>every ${PERIOD_TEXT[bond.frequency]}</span>` : '–');
}

function renderMethodCard(k, m) {
  const ytmEl = $(`[data-k="${k}-ytm"]`);
  if (m.converged) countUp(ytmEl, m.annual_ytm, x => `${x.toFixed(4)}%`);
  else ytmEl.textContent = 'No answer';
  const status = $(`[data-k="${k}-status"]`);
  status.className = `badge ${m.converged ? 'ok' : 'fail'}`;
  status.innerHTML = m.converged ? '<i data-lucide="check"></i>Completed' : '<i data-lucide="x"></i>Not completed';
  set(`${k}-iter`, m.iterations);
  set(`${k}-state`, m.converged ? 'Calculation completed' : 'Could not finish');
  set(`${k}-note`, m.converged ? '' : friendlyFailure(m));
}

function countUp(el, target, fmt, suffix = '') {
  if (REDUCED_MOTION) { el.innerHTML = fmt(target) + suffix; return; }
  const t0 = performance.now(), ms = 700;
  const step = now => {
    const p = Math.min(1, (now - t0) / ms);
    el.innerHTML = fmt(p < 1 ? target * (1 - (1 - p) ** 3) : target) + suffix;
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ---------- comparison (plain English, generated from the actual results) ---------- */
function renderComparison(d) {
  const { bisection: b, newton_raphson: n, comparison: c } = d;
  const tile = (k, m) => {
    set(`cmp-${k}`, m.converged ? pct(m.annual_ytm, 4) : 'No answer');
    set(`cmp-${k}-sub`, m.converged ? `in ${steps(m.iterations)}` : 'Could not finish');
  };
  tile('bis', b);
  tile('nr', n);
  if (c.ytm_difference == null) {
    set('cmp-diff', '–'); set('cmp-diff-sub', 'Needs both methods to finish');
  } else {
    set('cmp-diff', `${diffText(c.ytm_difference)}%`);
    set('cmp-diff-sub', c.ytm_difference < 0.001 ? 'Practically identical' : 'percentage points');
  }
  const fewer = {
    newton_raphson: ['Method 2', `${steps(n.iterations)} vs ${b.iterations}`],
    bisection: ['Method 1', `${steps(b.iterations)} vs ${n.iterations}`],
    tie: ['Tie', `Both needed ${steps(b.iterations)}`],
  }[c.fewer_iterations] || ['–', 'Needs both methods to finish'];
  set('cmp-fewer', fewer[0]); set('cmp-fewer-sub', fewer[1]);
  $('#interpretation-text').innerHTML = explain(d).map(s => `<p>${s}</p>`).join('');
}

function explain(d) {
  const { bond, bisection: b, newton_raphson: n, comparison: c } = d;
  const out = [];
  if (b.converged && n.converged) {
    out.push(`Both methods arrived at the same answer: an expected annual return of about <strong>${pct(n.annual_ytm, 2)}</strong>. Their results differ by only ${diffText(c.ytm_difference)} percentage points, far too small to matter.`);
    const s1 = b.iterations, s2 = n.iterations;
    if (s2 < s1) out.push(`Method 2 (Smart Calculation) finished in ${steps(s1 - s2).replace('step', 'fewer step')} (${s2} vs ${s1}) because each estimate also tells it which direction to move and how far. Method 1 (Step-by-Step) took more steps but narrowed down the answer in a slow, steady way that always works.`);
    else if (s1 < s2) out.push(`Method 1 (Step-by-Step) finished in ${steps(s2 - s1).replace('step', 'fewer step')} this time (${s1} vs ${s2}).`);
    else out.push(`Both methods needed the same number of steps (${s1}).`);
  } else if (b.converged || n.converged) {
    const [ok, okName, badName] = b.converged ? [b, NAME.bisection, NAME.newton_raphson] : [n, NAME.newton_raphson, NAME.bisection];
    out.push(`${okName} found an expected annual return of ${pct(ok.annual_ytm, 2)}, but ${badName} couldn't find a reliable answer for these values.`);
  } else {
    return [MSG.generic];
  }

  const ytm = bestOf(d).annual_ytm, rate = bond.coupon_rate;
  const P = num(bond.market_price), FV = num(bond.face_value), gap = num(Math.abs(bond.face_value - bond.market_price));
  if (bond.pricing_status === 'par') {
    out.push(`You're paying exactly the bond's original value (${FV}), so your expected return equals the ${rate}% interest rate.`);
  } else if (bond.pricing_status === 'discount') {
    out.push(rate === 0
      ? `This bond pays no interest, so all of your return comes from the ${gap} you gain when it pays back ${FV} at the end.`
      : `You're paying less than the bond's original value (${P} vs ${FV}), so on top of the interest you also gain ${gap} when it ends. That's why your expected return (${pct(ytm, 2)}) is higher than the ${rate}% interest rate.`);
  } else {
    out.push(`You're paying more than the bond's original value (${P} vs ${FV}) and will only get ${FV} back at the end. That ${gap} loss is spread over the years, which is why your expected return (${pct(ytm, 2)}) is lower than the ${rate}% interest rate.`);
  }
  if (ytm < 0) out.push(`Note: in total you would get back less than you pay (${num(bond.total_cash_flows)} vs ${P}), so the expected return is negative.`);
  return out;
}

// Technical comparison table, shown inside "Explore the Mathematics".
function renderTechnical(d) {
  const { bisection: b, newton_raphson: n, settings } = d;
  const lastErr = m => m.history.length ? m.history[m.history.length - 1].error : null;
  const rows = [
    ['Annual nominal YTM', pct(b.annual_ytm, 6), pct(n.annual_ytm, 6)],
    ['Periodic yield r (decimal)', dec(b.periodic_yield), dec(n.periodic_yield)],
    ['Iterations', b.iterations, n.iterations],
    ['Converged', b.converged ? '✓ Yes' : '✗ No', n.converged ? '✓ Yes' : '✗ No'],
    ['Residual |P(r) − P|', sci(b.residual), sci(n.residual)],
    ['Final error estimate', `${sci(lastErr(b))} <span class="muted">half-width</span>`, `${sci(lastErr(n))} <span class="muted">step |Δr|</span>`],
    ['Starting point', b.bracket ? `[${b.bracket.map(x => x.toFixed(2)).join(', ')}]` : '–', `r₀ = ${n.initial_guess.toFixed(6)}`],
    ['Stopping rule', `(b − a)/2 < ${settings.tolerance.toExponential(0)}`, `|r<sub>n+1</sub> − r<sub>n</sub>| < ${settings.tolerance.toExponential(0)}`],
    ['Solver message', esc(b.message), esc(n.message)],
  ];
  $('#compare-body').innerHTML = rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('');
}

/* ---------- charts ---------- */
function makeChart(id, config) {
  state.charts[id]?.destroy();
  delete state.charts[id];
  if (window.Chart) state.charts[id] = new Chart($(`#${id}`), config);
}

function renderCharts(d) {
  const { bisection: b, newton_raphson: n, bond, price_curve: curve, settings } = d;
  const tooltip = { backgroundColor: C.navy, padding: 10, cornerRadius: 8, titleFont: { weight: '600' } };
  const toPP = x => x * bond.frequency * 100;   // periodic decimal → annual percentage points

  makeChart('iter-chart', {
    type: 'bar',
    data: {
      labels: ['Method 1 — Step-by-Step', 'Method 2 — Smart'],
      datasets: [{ data: [b.iterations, n.iterations], backgroundColor: [C.bis, C.nr], borderRadius: 8, barThickness: 34 }],
    },
    options: {
      indexAxis: 'y', maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { ...tooltip, callbacks: { label: ctx => ` ${ctx.raw} calculation steps` } } },
      scales: { x: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: C.grid }, title: { display: true, text: 'Number of calculation steps' } }, y: { grid: { display: false } } },
    },
  });

  // Distance from the answer, shown in annual percentage points so it matches the step table.
  const errPts = m => m.history.filter(h => h.error > 0).map(h => ({ x: h.iteration, y: toPP(h.error) }));
  const maxIt = Math.max(b.iterations, n.iterations, 2);
  const tol = toPP(settings.tolerance);
  makeChart('conv-chart', {
    type: 'line',
    data: {
      datasets: [
        { label: 'Method 1', data: errPts(b), borderColor: C.bis, backgroundColor: C.bis, pointRadius: 2.5, borderWidth: 2, tension: 0 },
        { label: 'Method 2', data: errPts(n), borderColor: C.nr, backgroundColor: C.nr, pointRadius: 4, borderWidth: 2, tension: 0 },
        { label: 'Accurate enough', data: [{ x: 1, y: tol }, { x: maxIt, y: tol }], borderColor: C.muted, borderDash: [5, 5], borderWidth: 1.5, pointRadius: 0 },
      ],
    },
    options: {
      maintainAspectRatio: false, parsing: false,
      interaction: { mode: 'nearest', intersect: false },
      plugins: {
        legend: { labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true } },
        tooltip: { ...tooltip, callbacks: { title: i => `Step ${i[0].raw.x}`, label: ctx => ` ${ctx.dataset.label}: within ±${smallPct(ctx.raw.y)}` } },
      },
      scales: {
        x: { type: 'linear', min: 1, max: maxIt, ticks: { precision: 0 }, grid: { color: C.grid }, title: { display: true, text: 'Calculation step' } },
        y: {
          type: 'logarithmic', grid: { color: C.grid }, title: { display: true, text: 'Distance from answer' },
          ticks: { callback: v => (Math.abs(Math.log10(v) % 1) < 1e-9 ? (v >= 0.01 ? `${+v.toPrecision(1)}%` : `${v.toExponential(0)}%`) : '') },
        },
      },
    },
  });

  const xs = curve.map(p => p.annual_ytm);
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const root = bestOf(d);
  makeChart('curve-chart', {
    type: 'scatter',
    data: {
      datasets: [
        { label: 'Bond price at each return', data: curve.map(p => ({ x: p.annual_ytm, y: p.price })), showLine: true, borderColor: C.bis, borderWidth: 2.5, pointRadius: 0, fill: 'start', backgroundColor: 'rgba(67,97,238,0.06)', order: 3 },
        { label: `Price you pay (${num(bond.market_price)})`, data: [{ x: xMin, y: bond.market_price }, { x: xMax, y: bond.market_price }], showLine: true, borderColor: C.navy, borderDash: [6, 5], borderWidth: 1.5, pointRadius: 0, order: 4 },
        { label: 'Your expected return', data: root ? [{ x: root.annual_ytm, y: bond.market_price }] : [], pointRadius: 7, pointHoverRadius: 9, backgroundColor: C.green, borderColor: '#fff', borderWidth: 2, order: 1 },
        { label: 'Selected step', data: [], pointRadius: 7, pointHoverRadius: 9, backgroundColor: C.amber, borderColor: '#fff', borderWidth: 2, order: 0 },
        { label: DIRECTION_LABEL, data: [], showLine: true, borderColor: C.nr, borderWidth: 2, pointRadius: 3, pointBackgroundColor: C.nr, order: 2 },
      ],
    },
    options: {
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, filter: item => item.text !== DIRECTION_LABEL || state.tab === 'newton_raphson' } },
        tooltip: { ...tooltip, callbacks: { label: ctx => ` ${ctx.dataset.label}: return ${ctx.raw.x.toFixed(4)}%, price ${num(ctx.raw.y)}` } },
      },
      scales: {
        x: { type: 'linear', min: xMin, max: xMax, grid: { color: C.grid }, title: { display: true, text: 'Expected annual return (%)' }, ticks: { callback: v => `${v.toFixed(1)}%` } },
        y: { grid: { color: C.grid }, title: { display: true, text: 'Bond price' } },
      },
    },
  });
}

/* ---------- step-by-step explorer ---------- */
const ITER_COLS = {
  bisection: ['Step', 'Lowest possible return', 'Highest possible return', 'Middle guess', 'Calculation difference', 'Remaining uncertainty'],
  newton_raphson: ['Step', 'Current guess', 'Calculation difference', 'Rate of change', 'Next guess', 'Change from last guess'],
};
const DEFAULT_CAPTION = 'Click a step in the table below to see it on this chart.';

function renderIterTable() {
  const d = state.result;
  $('#iter-head').innerHTML = `<tr>${ITER_COLS[state.tab].map(h => `<th>${h}</th>`).join('')}</tr>`;
  if (!d) return;
  const m = d[state.tab];
  const annual = r => pct(r * d.bond.frequency * 100, 6);
  const pp = e => `±${smallPct(e * d.bond.frequency * 100)}`;
  const rows = state.tab === 'bisection'
    ? m.history.map(h => [h.iteration, annual(h.lower), annual(h.upper), annual(h.midpoint), fval(h.f_mid), pp(h.error)])
    : m.history.map(h => [h.iteration, annual(h.r), fval(h.f), h.f_prime.toFixed(2), annual(h.r_new), pp(h.error)]);
  const last = rows.length - 1;
  $('#iter-body').innerHTML = rows.length
    ? rows.map((r, i) => `<tr data-i="${i}" class="${i === last && m.converged ? 'final' : ''}">${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')
    : '<tr><td colspan="6" class="muted">No calculation steps were needed.</td></tr>';
  const done = state.tab === 'bisection' ? 'the range of possible answers became tiny' : 'the answer stopped changing';
  $('#iter-message').textContent = m.converged
    ? `✓ ${NAME[state.tab]} finished in ${steps(m.iterations)}: ${done}. "Calculation difference" is how far the bond price at that guess is from the price you pay; it reaches about 0 at the answer.`
    : `✗ ${friendlyFailure(m)}`;
  selectIteration(null);
}

function selectIteration(i) {
  $$('#iter-body tr.selected').forEach(tr => tr.classList.remove('selected'));
  if (i != null) $(`#iter-body tr[data-i="${i}"]`)?.classList.add('selected');
  const chart = state.charts['curve-chart'];
  const d = state.result;
  const caption = $('#curve-caption');
  if (!chart || !d) { caption.textContent = ''; return; }
  const [, , , point, direction] = chart.data.datasets;
  point.data = []; direction.data = [];
  if (i == null) { caption.textContent = DEFAULT_CAPTION; chart.update(); return; }

  const P = d.bond.market_price, toAnnual = r => r * d.bond.frequency * 100;
  const h = d[state.tab].history[i];
  const isNR = state.tab === 'newton_raphson';
  const r = isNR ? h.r : h.midpoint;
  const price = (isNR ? h.f : h.f_mid) + P;     // P(r) = f(r) + market price
  const x = toAnnual(r);
  const { min, max } = chart.options.scales.x;
  point.data = [{ x, y: price }];
  if (isNR) direction.data = [{ x, y: price }, { x: toAnnual(h.r_new), y: P }];  // the tangent meets the price line at the next guess

  const gap = price - P;
  const where = x < min || x > max ? ' (this guess is off the edge of the chart)' : '';
  const verdict = Math.abs(gap) < 0.005 ? 'practically the same as the price you pay'
    : `${num(Math.abs(gap))} ${gap > 0 ? 'more' : 'less'} than the price you pay, so the answer is ${gap > 0 ? 'a higher' : 'a lower'} return`;
  caption.textContent = `${isNR ? 'Method 2' : 'Method 1'}, step ${h.iteration}: at a return of ${x.toFixed(4)}% a year${where}, the bond would be worth ${num(price)}, which is ${verdict}.`
    + (isNR ? ` The purple calculation direction line points to the next guess, ${toAnnual(h.r_new).toFixed(4)}%.` : '');
  chart.update();
}

/* ---------- session history ---------- */
function renderHistory() {
  const body = $('#history-body');
  $('#clear-history').disabled = !state.history.length;
  if (!state.history.length) {
    body.innerHTML = '<tr><td colspan="9" class="muted">No calculations yet.</td></tr>';
    return;
  }
  body.innerHTML = state.history.map((e, i) => {
    const { inputs: x, data: { bisection: b, newton_raphson: n, bond } } = e;
    return `<tr data-i="${i}" title="Show this calculation again">
      <td>${e.time.toLocaleTimeString()}</td><td>${num(x.face_value)}</td><td>${num(x.market_price)}</td>
      <td>${x.coupon_rate}%</td><td>${x.years}</td><td>${FREQ_TEXT[bond.frequency]}</td>
      <td>${pct(b.annual_ytm)}</td><td>${pct(n.annual_ytm)}</td><td>${b.iterations} / ${n.iterations}</td></tr>`;
  }).join('');
}

/* ---------- CSV export ---------- */
function downloadCSV() {
  const d = state.result;
  if (!d) return;
  const { bond: bd, bisection: b, newton_raphson: n, comparison: c, settings } = d;
  const ann = r => r * bd.frequency * 100;
  const plain = s => s.replace(/<[^>]+>/g, '');
  const rows = [
    ['YieldLab - Bond Return Report'], ['Generated', new Date().toISOString()], [],
    ['YOUR BOND'], ['Original Bond Value (face value)', bd.face_value], ['Current Bond Price (market price)', bd.market_price],
    ['Annual Interest Rate (%) (coupon rate)', bd.coupon_rate], ['Years Until Bond Ends', bd.years],
    ['Interest Payment Frequency', `${FREQ_TEXT[bd.frequency]} (${bd.frequency})`],
    ['Interest per Payment (coupon C)', bd.coupon_payment], ['Number of Payments (N)', bd.periods], ['Bought at', bd.pricing_status], [],
    ['RESULTS', 'Method 1 - Step-by-Step (Bisection)', 'Method 2 - Smart Calculation (Newton-Raphson)'],
    ['Calculation Completed (converged)', b.converged, n.converged],
    ['Expected Annual Return % (YTM)', b.annual_ytm, n.annual_ytm],
    ['Return per Payment Period (periodic yield, decimal)', b.periodic_yield, n.periodic_yield],
    ['Calculation Steps (iterations)', b.iterations, n.iterations],
    ['Calculation Accuracy |P(r) - P|', b.residual, n.residual],
    ['Technical Message', b.message, n.message], [],
    ['Difference Between Results (percentage points)', c.ytm_difference ?? 'N/A'],
    ['Tolerance (periodic yield)', settings.tolerance], [],
    ['WHAT THIS MEANS'], ...explain(d).map(s => [plain(s)]), [],
    ['METHOD 1 STEPS (Bisection; values are per payment period, decimal)'],
    ['Step', 'Lower bound a', 'Upper bound b', 'Middle guess c', 'Calculation difference f(c)', 'Uncertainty (b-a)/2', 'Middle guess as annual return (%)'],
    ...b.history.map(h => [h.iteration, h.lower, h.upper, h.midpoint, h.f_mid, h.error, ann(h.midpoint)]), [],
    ['METHOD 2 STEPS (Newton-Raphson; values are per payment period, decimal)'],
    ['Step', 'Current guess r_n', 'Calculation difference f(r_n)', "Rate of change f'(r_n)", 'Next guess r_n+1', 'Change |r_n+1 - r_n|', 'Next guess as annual return (%)'],
    ...n.history.map(h => [h.iteration, h.r, h.f, h.f_prime, h.r_new, h.error, ann(h.r_new)]),
  ];
  const cell = v => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `yieldlab_results_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv` });
  document.body.append(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  toast('Your results were downloaded.');
}

/* ---------- misc UI ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function resetResults() {
  state.result = null;
  Object.keys(state.charts).forEach(id => { state.charts[id].destroy(); delete state.charts[id]; });
  $('#results-empty').hidden = false;
  $('#results-body').hidden = true;
  $('#compare-empty').hidden = false;
  $('#compare-content').hidden = true;
  $('#csv-btn').disabled = true;
  $('#compare-body').innerHTML = '<tr><td colspan="3" class="muted">Run a calculation to see the technical details.</td></tr>';
  $('#iter-body').innerHTML = '<tr><td class="muted">Run a calculation to see each step.</td></tr>';
  $('#iter-message').textContent = '';
  $('#curve-caption').textContent = '';
  renderIterTable();
}

/* ---------- wiring ---------- */
form.addEventListener('submit', e => { e.preventDefault(); if (validate()) calculate(readInputs()); });
form.addEventListener('reset', () => { clearErrors(); resetResults(); toast('Starting over.'); });
form.addEventListener('input', e => { if (e.target.name) setFieldError(e.target.name, ''); });

$$('[data-action="sample"]').forEach(btn => btn.addEventListener('click', () => {
  fillForm(SAMPLE);
  $('#nav-links').classList.remove('open');
  if (btn.closest('.nav')) { $('#calculator').scrollIntoView({ behavior: 'smooth' }); calculate({ ...SAMPLE }); }
  else toast('Example bond loaded. Click Calculate My Return.');
}));

$('#csv-btn').addEventListener('click', downloadCSV);
$('#clear-history').addEventListener('click', () => { state.history = []; renderHistory(); toast('History cleared.'); });
$('#history-body').addEventListener('click', e => {
  const tr = e.target.closest('tr[data-i]');
  if (!tr) return;
  const entry = state.history[tr.dataset.i];
  fillForm(entry.inputs);
  state.result = entry.data;
  render(entry.data);
  $('#results').scrollIntoView({ behavior: 'smooth' });
});

$$('.tab').forEach(tab => tab.addEventListener('click', () => {
  state.tab = tab.dataset.tab;
  $$('.tab').forEach(t => { t.classList.toggle('active', t === tab); t.setAttribute('aria-selected', t === tab); });
  renderIterTable();
}));
$('#iter-body').addEventListener('click', e => {
  const tr = e.target.closest('tr[data-i]');
  if (tr) selectIteration(tr.classList.contains('selected') ? null : Number(tr.dataset.i));
});

const navToggle = $('#nav-toggle');
navToggle.addEventListener('click', () => {
  const open = $('#nav-links').classList.toggle('open');
  navToggle.setAttribute('aria-expanded', open);
});
$$('#nav-links a').forEach(a => a.addEventListener('click', () => $('#nav-links').classList.remove('open')));

/* ---------- boot ---------- */
if (window.Chart) {
  Chart.defaults.font.family = 'Inter, system-ui, sans-serif';
  Chart.defaults.color = C.muted;
}
if (window.renderMathInElement) {
  renderMathInElement(document.body, {
    delimiters: [{ left: '$$', right: '$$', display: true }, { left: '\\(', right: '\\)', display: false }],
    throwOnError: false,
  });
}
renderIterTable();
icons();
