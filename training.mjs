// Week boundaries follow local calendar days. Noon avoids DST jumps at midnight.
export function dayKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(v => String(v).padStart(2, '0')).join('-')
}

export function plusDays(key, days) {
  const date = new Date(key + 'T12:00:00')
  date.setDate(date.getDate() + days)
  return dayKey(date)
}

export function weekStart(date) {
  return plusDays(dayKey(date), -((date.getDay() + 6) % 7))
}

// Discard account, workout and exercise identifiers before crossing the loopback boundary.
export function createSnapshot(asOf, weeks = 16) {
  const end = weekStart(asOf)
  const start = plusDays(end, -7 * weeks)
  const keys = new Map()
  const seen = new Set()
  const sessions = []
  let invalidDates = 0
  let currentWeek = 0
  let oldest = null
  function add(workout) {
    if (!workout.id || !Array.isArray(workout.exercises)) throw Error('Unexpected workout')
    if (seen.has(workout.id)) return
    seen.add(workout.id)
    const date = new Date(workout.start_time)
    if (!workout.start_time || !Number.isFinite(+date)) {
      invalidDates++
      return
    }
    const day = dayKey(date)
    if (oldest === null || day < oldest) oldest = day
    if (day >= end) currentWeek++
    if (day < start || day >= end) return
    const exercises = workout.exercises.map(ex => {
      if (!Array.isArray(ex.sets)) throw Error('Unexpected sets')
      const title = String(ex.title || 'Unnamed exercise').replace(/[\x00-\x1F\x7F]/g, ' ').slice(0, 160)
      // An unidentified movement may not safely be paired with one in a different session.
      const key = ex.exercise_template_id || Symbol()
      if (!keys.has(key)) keys.set(key, keys.size)
      const sets = ex.sets.map(s => ({
        warmup: s.type === 'warmup',
        reps: Number.isSafeInteger(s.reps) && s.reps >= 0 ? s.reps : null,
        kg: Number.isFinite(s.weight_kg) && s.weight_kg >= 0 ? s.weight_kg : null,
        timed: s.duration_seconds > 0 || s.distance_meters > 0 || s.custom_metric > 0
      }))
      return { key: keys.get(key), title, sets }
    })
    sessions.push({ day, exercises })
  }
  return {
    add, start, end,
    reachedStart: () => oldest !== null && oldest < start,
    finish: (limited = false) => ({
      end, currentWeek, invalidDates, limited,
      coveredFrom: limited ? (oldest && plusDays(oldest, 1)) || end : start,
      sessions: sessions.sort((a, b) => a.day.localeCompare(b.day))
    })
  }
}

export function metricValue(set, metric) {
  if (set.warmup) return null
  if (metric === 'sets') return 1
  if (metric === 'reps') return set.reps
  if (metric === 'volume') return set.kg > 0 && set.reps !== null ? set.kg * set.reps : null
  throw Error('Unknown metric')
}

function bucket() {
  return { value: 0, working: 0, warmups: 0, usable: 0, reps: 0, weighted: 0,
    sessions: 0, timed: 0, blank: 0, byExercise: new Map() }
}

function addSet(b, key, set, metric) {
  if (set.warmup) {
    b.warmups++
    return
  }
  b.working++
  if (set.reps !== null) b.reps++
  else if (set.timed) b.timed++
  else b.blank++
  if (set.kg > 0 && set.reps !== null) b.weighted++
  const value = metricValue(set, metric)
  if (value === null) return
  b.value += value
  b.usable++
  b.byExercise.set(key, (b.byExercise.get(key) || 0) + value)
}

// The same exact kg value and exercise template must occur in both blocks.
function addPair(pairs, ex, set, side) {
  if (set.warmup || !(set.kg > 0) || set.reps === null) return
  const id = ex.key + '/' + set.kg
  if (!pairs.has(id)) pairs.set(id, {
    key: ex.key, title: ex.title, kg: set.kg, counts: [0, 0], reps: [0, 0]
  })
  const pair = pairs.get(id)
  pair.counts[side]++
  pair.reps[side] += set.reps
}

export function compare(snapshot, size = 6, metric = 'sets') {
  const start = plusDays(snapshot.end, -14 * size)
  const weeks = Array.from({ length: size * 2 }, (_, i) => {
    const day = plusDays(start, 7 * i)
    return { ...bucket(), day, covered: day >= snapshot.coveredFrom, entries: [] }
  })
  const byDate = new Map()
  for (const [i, week] of weeks.entries()) {
    for (let j = 0; j < 7; j++) byDate.set(plusDays(week.day, j), i)
  }
  const blocks = [bucket(), bucket()]
  const names = new Map()
  const pairs = new Map()
  for (const session of snapshot.sessions) {
    const index = byDate.get(session.day)
    if (index === undefined) continue
    const side = Number(index >= size)
    const week = weeks[index]
    const block = blocks[side]
    week.entries.push(session)
    week.sessions++
    block.sessions++
    for (const ex of session.exercises) {
      for (const set of ex.sets) {
        if (!set.warmup) names.set(ex.key, ex.title)
        addSet(week, ex.key, set, metric)
        addSet(block, ex.key, set, metric)
        addPair(pairs, ex, set, side)
      }
    }
  }
  const movements = Array.from(names, ([key, title]) => {
    const values = blocks.map(b => b.byExercise.get(key))
    const total = (values[0] || 0) + (values[1] || 0)
    return { key, title, values, total }
  }).sort((a, b) => b.total - a.total || a.title.localeCompare(b.title))
  const matched = [...pairs.values()].filter(p => p.counts.every(n => n > 0))
  for (const row of matched) {
    row.means = row.reps.map((sum, i) => sum / row.counts[i])
    row.support = Math.min(...row.counts)
  }
  matched.sort((a, b) => b.support - a.support ||
    b.counts[0] + b.counts[1] - a.counts[0] - a.counts[1] || a.title.localeCompare(b.title))
  const partial = weeks.some(w => !w.covered) || snapshot.invalidDates > 0
  return { size, metric, weeks, blocks, movements, matched, partial, start, end: snapshot.end }
}
