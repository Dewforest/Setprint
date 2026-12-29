import { compare, plusDays, metricValue } from './training.mjs'
import { sample } from './sample.mjs'

const $ = id => document.getElementById(id)
const fmt = (value, digits = 1) => value == null ? '—' :
  value.toLocaleString('en-US', { maximumFractionDigits: digits })
const safe = string => String(string).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const dateText = (day, year = false) => new Date(day + 'T12:00:00').toLocaleDateString('en-US',
  { month: 'short', day: 'numeric', ...(year && { year: 'numeric' }) })
const sign = n => n == null ? '—' : n && Math.abs(n) < .05 ? (n > 0 ? '+<0.05' : '−<0.05') : (n > 0 ? '+' : '') + fmt(n)
const plural = (n, word) => fmt(n) + ' ' + word + (n === 1 ? '' : 's')
const local = location.origin === 'http://127.0.0.1:8786'
const selected = (group, value) => {
  document.querySelectorAll('[data-' + group + ']').forEach(el =>
    el.setAttribute('aria-pressed', String(el.dataset[group] === value)))
}
let data = sample()
let report
let metric = 'sets'
let mode = 'total'
let unit = 'kg'
let focusKey = null
let showAll = false
let connected = false
let expiry, expiresAt, loading
const asWeight = kg => unit === 'kg' ? kg : kg * 2.2046226218
const asValue = value => value == null ? null : metric === 'volume' ? asWeight(value) : value
const label = () => ({ sets: 'work sets', reps: 'reps', volume: unit + ' × reps' })[metric]
const measure = () => mode === 'average' ? label() + ' per logged week' : label()
const shown = value => value == null ? '—' : fmt(asValue(value), mode === 'average' ? 1 : 2)
const different = (values, incomplete) => incomplete || values.some(x => x == null) ? null :
  asValue(values[1]) - asValue(values[0])

function denominator(i) {
  if (mode === 'total') return 1
  return report.weeks.slice(i * report.size, (i + 1) * report.size).filter(w => w.usable).length
}

function blockValues(values) {
  return values.map((v, i) => v == null || !denominator(i) ? null : v / denominator(i))
}

function renderSummary() {
  const { blocks, partial, size, weeks } = report
  const totals = blockValues(blocks.map(b => b.usable ? b.value : null))
  const delta = different(totals, partial)
  const whole = mode === 'total'
  const avgNote = whole ? '' : ' per logged week'
  const titleUnit = metric === 'sets' && !whole ? 'sets' : label()
  const deltaText = Math.abs(delta) < .05 ? '<0.05' : fmt(Math.abs(delta))
  $('headline').textContent = delta == null ? 'Training blocks' : delta === 0 ?
    'Steady ' + measure() : deltaText + (delta > 0 ? ' more ' : metric === 'volume' ? ' less ' : ' fewer ') +
    (Math.abs(delta) === 1 && metric !== 'volume' ? titleUnit.slice(0, -1) : titleUnit) + avgNote
  const sessions = blocks[0].sessions + blocks[1].sessions
  const percent = delta != null && totals[0] > 0 ? sign(delta / asValue(totals[0]) * 100) + '% · ' : ''
  $('lead').textContent = percent + plural(sessions, 'session') + ' · ' + dateText(report.start) +
    ' – ' + dateText(plusDays(report.end, -1), true)
  $('periods').innerHTML = blocks.map((block, i) => {
    const count = weeks.slice(i * size, (i + 1) * size).filter(w => w.usable).length
    return '<div><div class="block-name">' + (i ? 'Recent' : 'Earlier') +
      ' <span>· ' + count + '/' + size + ' weeks</span></div><div class="block-total"><strong>' +
      shown(totals[i]) + '</strong> <span>' + label() + (whole ? '' : ' / wk') + '</span></div></div>'
  }).join('')
  const blank = weeks.filter(w => !w.sessions && w.covered).length
  const unread = weeks.filter(w => w.sessions && !w.usable).length
  const records = blocks.reduce((n, b) => n + b.working, 0)
  const usable = blocks.reduce((n, b) => n + b.usable, 0)
  const notes = []
  if (partial) notes.push('Partial history. ' +
    (data.invalidDates ? plural(data.invalidDates, 'session') + ' with invalid dates excluded. ' : '') +
    (weeks.some(w => !w.covered) ? 'The 160-workout limit cuts into this window. ' : '') + 'Changes are hidden.')
  if (blank) notes.push(plural(blank, 'week') + ' without a logged workout. ' +
    (whole ? 'Block totals reflect the gap.' : 'Unlogged weeks are excluded from both averages.'))
  if (unread) notes.push(plural(unread, 'week') + ' with no usable ' + label() + '.')
  if (metric !== 'sets' && records) notes.push(fmt(usable) + ' of ' + fmt(records) + ' work sets contribute to ' +
    (metric === 'volume' ? 'volume.' : 'reps.'))
  if (!sessions) notes.push(data.currentWeek ? 'The current week is still in progress.' : 'Try a longer window.')
  if (!notes.length) notes.push('Every week has entries. Warm-ups are excluded from all comparisons.')
  $('notice').innerHTML = '<span class="flag ' + (partial || blank || unread ? 'striped' : '') +
    '" aria-hidden="true"></span><span>' + notes.join(' ') + '</span>' +
    (whole && blank && delta != null ? '<button data-mode="average" class="plain">Compare per logged week →</button>' : '')
}

function renderChart() {
  const { weeks, movements, size } = report
  const max = Math.max(1, ...weeks.map(w => w.value))
  const tiled = metric === 'sets' && max <= 62
  $('chart').classList.toggle('compact-values', metric === 'volume')
  const empty = w => !w.covered ? 'Partial history' : !w.sessions ? 'No workouts logged' : 'No usable ' + label()
  $('chart').innerHTML = weeks.map((week, i) => {
    const colorHeight = 212 * week.value / max
    const info = dateText(week.day) + (week.covered ? ' · ' : ' · Partial · ') + (week.usable ?
      shown(week.value) + ' ' + label() + ', ' + plural(week.sessions, 'session') : empty(week))
    const parts = []
    let y = colorHeight
    for (const [j, move] of movements.entries()) {
      const quantity = week.byExercise.get(move.key)
      if (!quantity) continue
      const height = 212 * quantity / max
      const each = tiled ? quantity : 1
      for (let n = 0; n < each; n++) {
        y -= height / each
        const h = height / each
        parts.push('<rect class="ink c' + Math.min(j, 6) + '" data-ink="' + move.key +
          '" x="0" y="' + Math.max(y, 0).toFixed(3) + '" width="100" height="' +
          Math.max(h * 0.65, h - (tiled ? 1.15 : 1.5)).toFixed(3) + '" rx="1.7"/>')
      }
    }
    const graphic = week.value > 0 ?
      '<svg width="100%" height="' + (88 * week.value / max).toFixed(3) +
      '%" viewBox="0 0 100 ' + colorHeight + '" preserveAspectRatio="none" aria-hidden="true">' + parts.join('') + '</svg>' :
      week.usable ? '<span class="zero"></span>' : '<span class="empty striped"></span>'
    const compact = week.usable ? Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
      .format(asValue(week.value)) : '–'
    return '<button class="week' + (i === size ? ' split' : '') + '" data-week="' + i +
      '" aria-label="' + safe(info) + '" title="' + safe(info) + '"><span class="stack">' +
      '<span class="bar-label">' + compact + '</span>' + graphic + '</span><span class="tick">' +
      dateText(week.day).replace(' ', ' <span>') + '</span></span></button>'
  }).join('')
  $('chart').classList.toggle('long', size === 8)
  $('plot-key').textContent = tiled ? 'One tile = one work set' : 'Weekly ' + label()
  $('hint').textContent = 'Select a week to inspect it'
  highlight(focusKey)
}

function highlight(key) {
  document.querySelectorAll('[data-ink]').forEach(part =>
    part.classList.toggle('quiet', key != null && Number(part.dataset.ink) !== key))
  document.querySelectorAll('[data-key]').forEach(row =>
    row.classList.toggle('active', key != null && Number(row.dataset.key) === key))
  const move = report.movements.find(m => m.key === key)
  $('highlight-help').textContent = move ? move.title + ' highlighted · labels show weekly totals' :
    report.movements.length > 6 ? 'Select a row to isolate it. Gray groups other exercises.' :
      'Select an exercise to highlight its sets.'
}

function renderLegend() {
  const { movements, partial } = report
  const compact = v => v != null && metric === 'volume' && Math.abs(v) >= 1000 ?
    Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(v) : fmt(v)
  $('rows').innerHTML = movements.slice(0, showAll ? undefined : 6).map((move, i) => {
    const values = blockValues(move.values)
    const delta = different(values, partial)
    const tooltip = move.title + ' · ' + shown(values[0]) + ' → ' + shown(values[1]) + ' ' + measure()
    return '<button class="move" data-key="' + move.key + '" aria-pressed="' + (focusKey === move.key) +
      '" title="' + safe(tooltip) + '" aria-label="' + safe(tooltip) + '">' +
      '<span class="movement"><i class="dot c' + Math.min(i, 6) + '"></i><span>' + safe(move.title) +
      '</span></span><span>' + compact(asValue(values[0])) + '</span><span>' + compact(asValue(values[1])) +
      '</span><strong class="' + (delta > 0 ? 'gain' : delta < 0 ? 'fall' : '') + '">' +
      (Math.abs(delta) >= 1000 && metric === 'volume' ? (delta > 0 ? '+' : '') + compact(delta) : sign(delta)) + '</strong></button>'
  }).join('') || '<p class="sub">No work sets logged in these weeks.</p>'
  $('more').innerHTML = movements.length > 6 ?
    '<button class="plain" id="all-moves" aria-expanded="' + showAll + '">' +
    (showAll ? 'Show top six' : 'All ' + movements.length + ' exercises') + '</button>' : ''
  highlight(focusKey)
}

function renderPairs() {
  const rows = report.matched.slice(0, 4)
  const high = Math.max(1, ...rows.flatMap(r => r.means))
  const line = (num, y, cls) => '<rect x="0" y="' + y + '" width="' + (100 * num / high) +
    '" height="6" rx="2" class="' + cls + '"/>'
  $('repeat').innerHTML = '<h2>At the same weight</h2><p class="sub">Average reps per work set, matched by exercise and exact load.</p>' +
    (rows.length ? '<div class="pair-head"><span>Exercise &amp; load</span><span></span><span>Earlier</span><span>Recent</span></div>' +
      rows.map((row, i) => '<button class="pair" data-pair="' + i + '"><span>' + safe(row.title) +
        '<small>' + fmt(asWeight(row.kg), 2) + ' ' + unit + ' · ' + row.counts.join(' / ') + ' sets</small></span>' +
        '<svg width="100%" height="18" viewBox="0 0 100 18" aria-hidden="true" preserveAspectRatio="none">' +
        line(row.means[0], 0, 'prior') + line(row.means[1], 11, 'recent') + '</svg>' +
        row.means.map(n => '<strong>' + n.toFixed(1) + '</strong>').join('') + '</button>').join('') :
      '<p class="empty-text">No exercise has both reps and the same positive logged weight in both blocks.</p>') +
    (report.matched.length > 4 ? '<button class="plain" id="all-pairs">All ' + report.matched.length + ' matched loads</button>' : '')
}

function renderCoverage() {
  const sum = field => report.blocks[0][field] + report.blocks[1][field]
  const work = sum('working')
  const rows = [
    ['Weeks with workouts', report.weeks.filter(w => w.sessions).length, report.weeks.length],
    ['Sets with reps', sum('reps'), work], ['Sets with weight and reps', sum('weighted'), work]
  ]
  $('coverage').innerHTML = '<h2>Log coverage</h2><p class="sub">' + plural(work, 'work set') +
    ' · ' + fmt(sum('warmups')) + ' warm-ups excluded</p>' +
    rows.map(([text, present, total]) => '<div class="check"><span>' + text + '</span><strong>' +
      (total ? fmt(present) + ' / ' + fmt(total) : '—') + '</strong><progress value="' + present +
      '" max="' + Math.max(1, total) + '" aria-label="' + text + '"></progress></div>').join('') +
    '<p class="explain">' + (sum('timed') ? plural(sum('timed'), 'set') + ' with time, distance or steps and no reps. ' : '') +
    (sum('blank') ? plural(sum('blank'), 'set') + ' with no reps or other count. ' : '') +
    'Volume uses positive weight and recorded reps.</p><button class="plain" id="audit">Inspect excluded sets →</button>'
}

function render() {
  report = compare(data, Number($('range').value), metric)
  selected('metric', metric)
  selected('mode', mode)
  selected('unit', unit)
  renderSummary()
  renderLegend()
  renderChart()
  renderPairs()
  renderCoverage()
}

function openPanel(title, body) {
  $('panel-title').textContent = title
  $('content').innerHTML = body
  if (!$('panel').open) $('panel').showModal()
  $('panel').scrollTop = 0
}

function setText(set) {
  if (set.warmup) return 'Warm-up'
  const kg = set.kg == null ? '' : fmt(asWeight(set.kg), 2) + ' ' + unit + ' × '
  return kg + (set.reps == null ? (set.timed ? 'Timed / distance / steps' : 'Reps absent') : plural(set.reps, 'rep'))
}

function inspect(index) {
  const week = report.weeks[index]
  const body = week.entries.map((s, i) => '<h3>' + dateText(s.day) + ' · Session ' + (i + 1) + '</h3>' +
    s.exercises.map(ex => '<div class="entry"><b>' + safe(ex.title) + '</b><span>' +
      (ex.sets.map(setText).join(' · ') || 'No sets recorded') + '</span></div>').join('')).join('')
  openPanel(dateText(week.day) + ' – ' + dateText(plusDays(week.day, 6), true),
    (week.covered ? '' : '<p>Partial history. This week falls at or beyond the import limit.</p>') +
    (body ? '<p>' + shown(week.usable ? week.value : null) + ' ' + label() + ' · ' +
      plural(week.working, 'work set') + ' · ' + fmt(week.warmups) + ' warm-ups</p>' + body :
      '<p>No workouts in this snapshot for this week. The log cannot tell us whether you trained.</p>'))
}

function audit() {
  const excluded = []
  for (const week of report.weeks) {
    for (const session of week.entries) {
      for (const ex of session.exercises) {
        const skipped = ex.sets.filter(s => !s.warmup && metricValue(s, 'volume') === null)
        if (skipped.length) excluded.push('<div class="entry"><b>' + dateText(session.day) + ' · ' +
          safe(ex.title) + '</b><span>' + skipped.map(setText).join(' · ') + '</span></div>')
      }
    }
  }
  openPanel('Outside the volume total', '<p>These work sets have no positive weight or no rep count. Bodyweight and timed movements can be perfectly valid. Setprint never fills a blank with zero.</p>' +
    (excluded.join('') || '<p>No excluded work sets.</p>'))
}

function showPairs(index) {
  const list = index == null ? report.matched : [report.matched[index]]
  openPanel('Same load, different blocks', '<p>Each row pairs the same exercise ID and exact weight in both blocks. Set counts show how much each average rests on. Other conditions may differ.</p>' +
    list.map(p => '<h3>' + safe(p.title) + ' · ' + fmt(asWeight(p.kg), 2) + ' ' + unit + '</h3>' +
      p.means.map((value, i) => '<div class="entry"><b>' + (i ? 'Recent' : 'Earlier') +
      '</b><span>' + plural(p.reps[i], 'rep') + ' ÷ ' + plural(p.counts[i], 'set') + ' = ' +
      value.toFixed(2) + ' reps per set</span></div>').join('')).join(''))
}

function help() {
  openPanel('How Setprint compares blocks',
    '<h3>Two equal windows</h3><p>Each block has four, six or eight complete Monday–Sunday weeks, using local dates. The current week stays out. Each bar shows one week. A striped gap has no usable value. A recorded zero gets a line.</p>' +
    '<h3>Work sets, reps and volume</h3><p>All non-warm-up sets count, including drop sets and failure sets. Reps include recorded zeros. Volume adds logged positive weight × reps, without guessing bodyweight, assistance, or a multiplier for dumbbells. No adjustment is made for differences in equipment.</p>' +
    '<h3>Gaps change the comparison</h3><p>Per logged week divides each block and its exercise rows by the number of weeks with at least one usable entry for this measure. Bar heights always show weekly totals. A dash means a value or comparison is unavailable. Values are rounded for display.</p>' +
    '<h3>Same exercise, same load</h3><p>Matching uses the exercise template identifier and exact weight in kilograms, before unit conversion. Mean reps are weighted by sets. The four most represented matches appear first, ranked by the smaller set count across blocks. The order of exercises in a workout does not affect matching.</p>' +
    '<h3>Your data</h3><p>' + (connected ? 'This is a one-time snapshot. Disconnect &amp; clear removes it from the page.' :
      'The example is fictional. To use your account, start Setprint locally on the device you use to sign in.') +
    ' <a href="./privacy.html">Privacy</a> · <a href="./install.html">Setup</a></p>')
}

async function request(path, consent = false, signal) {
  const response = await fetch('/' + path, {
    method: 'POST', headers: { 'X-Setprint': '1', ...(consent && { 'X-Setprint-Consent': 'snapshot' }) },
    cache: 'no-store', redirect: 'error', signal
  })
  const body = await response.json()
  if (!response.ok) throw Error(body.error)
  return body
}

function message(text) {
  $('status').textContent = text
  $('status').hidden = !text
}

async function connect() {
  let ready = false
  if (local) {
    try { ready = (await request('status')).ready }
    catch {
      openPanel('Local server unavailable', '<p>Check that Setprint is running on this computer, then reload this page.</p>')
      return
    }
  }
  if (!ready) {
    openPanel('Connect on your own device', '<p>' + (local ?
      'This local server is running in sample mode. Your server operator must configure a read-only Hevy OAuth app first.' :
      'This public preview contains only invented workouts. The local edition connects to Hevy through a server on your own computer.') +
      '</p><p>Use a local OAuth configuration that you control. Your workouts stay on that computer. Never paste a secret into this page.</p><a class="primary" href="./install.html">View local setup →</a>')
    return
  }
  openPanel('One read-only snapshot',
    '<p>Setprint is an independent tool for Hevy users aged 16 or older. Only continue on your own device with a trusted local server.</p>' +
    '<h3>Read workouts and exercise history</h3><p>Setprint asks Hevy for recent workouts to compare up to 16 full weeks. The server reads up to 160 workouts once and discards notes, media, account details and credentials from the response. The page gets exercise names, local dates, set types and logged metrics.</p>' +
    '<p>Only Hevy and this local installation participate. No edits, background sync, AI processing or analytics. Your view clears on leaving, after 15 minutes or when you disconnect. You can revoke the app in Hevy under Apps and AI plugins.</p>' +
    '<label class="consent"><input id="consent" type="checkbox"><span>I am at least 16 and explicitly consent to Setprint processing my workout history, including any health information it reveals, on this device for this comparison.</span></label>' +
    '<p><a href="./privacy.html">Privacy</a> · <a href="./terms.html">Terms</a></p>' +
    '<button id="authorize" class="primary" disabled>Continue to Hevy ↗</button>')
}

function clearView(reason) {
  clearTimeout(expiry)
  loading?.abort()
  loading = null
  connected = false
  if ($('panel').open) $('panel').close()
  $('content').replaceChildren()
  $('panel-title').textContent = ''
  $('source').textContent = 'Sample data'
  $('clear').hidden = true
  $('connect').hidden = false
  $('workspace').hidden = false
  focusKey = null
  showAll = false
  data = sample()
  render()
  message(reason)
}

async function receive() {
  const attempt = new AbortController()
  loading = attempt
  $('connect').hidden = true
  $('clear').hidden = false
  message('Reading one snapshot from Hevy…')
  try {
    const snapshot = await request('snapshot', false, attempt.signal)
    if (attempt.signal.aborted) return
    data = snapshot
    connected = true
    $('source').textContent = 'Hevy snapshot'
    $('workspace').hidden = false
    render()
    message('Snapshot on this device only. Clears in 15 minutes or when you leave. To revoke access, open Apps and AI plugins in Hevy.')
    expiresAt = Date.now() + 15 * 60_000
    expiry = setTimeout(expire, 15 * 60_000)
  } catch (error) {
    if (attempt.signal.aborted) return
    const failure = {
      limited: 'Hevy’s request limit was reached. Try later.',
      authorization: 'Hevy could not authorize this read. Check the app settings and reconnect.',
      forbidden: 'The one-time connection expired or was already used. Connect again.'
    }
    clearView((failure[error.message] || 'The snapshot could not be loaded. No partial import is shown.') +
      ' Showing sample data.')
  } finally {
    if (loading === attempt) loading = null
  }
}

function expire() {
  if (connected) clearView('The private view expired. Showing sample data.')
}
document.addEventListener('visibilitychange', () => {
  if (connected && Date.now() >= expiresAt) expire()
})
window.addEventListener('pagehide', () => {
  if (connected || loading) clearView('Private view cleared. Showing sample data.')
})

$('range').addEventListener('change', () => { focusKey = null; showAll = false; render() })
$('help').onclick = $('foot-help').onclick = help
$('close').onclick = () => $('panel').close()
$('panel').addEventListener('close', () => {
  $('content').replaceChildren()
  $('panel-title').textContent = ''
})
$('connect').onclick = connect
$('clear').onclick = () => clearView('Local data cleared. Revoke Setprint separately in Hevy under Apps and AI plugins. Showing sample data.')
$('rows').addEventListener('pointerover', event => {
  const row = event.target.closest('[data-key]')
  if (row && event.pointerType === 'mouse') highlight(Number(row.dataset.key))
})
$('rows').addEventListener('pointerleave', () => highlight(focusKey))
document.addEventListener('change', event => {
  if (event.target.id === 'consent') $('authorize').disabled = !event.target.checked
})
document.addEventListener('click', async event => {
  const button = event.target.closest('button')
  if (!button) return
  const action = button.dataset
  if (action.metric || action.mode || action.unit) {
    if (action.metric) {
      metric = action.metric
      focusKey = null
      showAll = false
    }
    if (action.mode) mode = action.mode
    if (action.unit) unit = action.unit
    render()
    if (!button.isConnected) document.querySelector('.mode [aria-pressed="true"]').focus()
  }
  if (action.week !== undefined) inspect(Number(action.week))
  if (action.pair !== undefined) showPairs(Number(action.pair))
  if (action.key !== undefined) {
    const key = Number(action.key)
    focusKey = focusKey === key ? null : key
    document.querySelectorAll('[data-key]').forEach(el =>
      el.setAttribute('aria-pressed', String(Number(el.dataset.key) === focusKey)))
    highlight(focusKey)
  }
  if (button.id === 'all-moves') {
    showAll = !showAll
    if (!showAll) focusKey = null
    renderLegend()
    $('all-moves').focus()
  }
  if (button.id === 'all-pairs') showPairs()
  if (button.id === 'audit') audit()
  if (button.id === 'authorize' && local && $('consent')?.checked) {
    button.disabled = true
    try {
      const result = await request('begin', true)
      if (button.isConnected && $('consent')?.checked) location.assign(result.authorize)
    } catch {
      openPanel('Connection unavailable', '<p>Check the local OAuth setup and try again. No workouts were loaded.</p>')
    }
  }
})

const result = location.hash.slice(1)
if (local && result) history.replaceState(null, '', '/')
if (local && result === 'snapshot') receive()
else {
  $('workspace').hidden = false
  render()
  if (local && result === 'invalid') message('That connection could not be verified. Showing sample data.')
  if (local && result === 'declined') message('You declined access. Showing sample data.')
}
