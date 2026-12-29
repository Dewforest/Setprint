import { createSnapshot, plusDays } from './training.mjs'

// Invented training log. Stable local dates keep the example identical in every time zone.
export function sample() {
  const log = createSnapshot(new Date(2026, 11, 29, 12))
  const lifts = ['Bench Press', 'Back Squat', 'Lat Pulldown', 'Deadlift', 'Pull Up', 'Plank']
  const bench = [6, 7, 8, 7, 7, 8, 7, 6, 9, 8, 10, 11, 10, 12, 10, 11]
  const squat = [6, 7, 5, 5, 6, 7, 8, 5, 7, 6, 5, 6, 6, 5, 7, 6]
  const pull = [5, 4, 7, 6, 6, 5, 7, 4, 5, 6, 8, 7, 6, 8, 7, 8]
  for (let week = 0; week < 16; week++) {
    if (week === 7) continue
    const counts = [bench[week], squat[week], pull[week], 3 + week % 3, 2 + week % 3, 2 + week % 2]
    const sessions = week === 12 || week === 14 ? 2 : 3
    const parts = Array.from({ length: sessions }, () => [])
    for (const [i, count] of counts.entries()) {
      const split = i < 3 ? 2 : 1
      for (let part = 0; part < split; part++) {
        const n = part === 0 ? Math.ceil(count / split) : Math.floor(count / split)
        const load = [60, week < 12 ? 80 : 85, 45, 100, null, null][i]
        const sets = []
        if (i < 4) sets.push({ type: 'warmup', weight_kg: 20, reps: 8 })
        for (let k = 0; k < n; k++) {
          const reps = [7 + (week >= 10 ? 2 : 0), 6, 11, 5, 7][i]
          const missing = i === 0 && week === 11 && part === 0 && k < 2
          sets.push({
            type: i === 4 && k === n - 1 ? 'failure' : 'normal',
            weight_kg: load,
            reps: missing || i === 5 ? null : reps + (week + k + part) % 3 - 1,
            duration_seconds: i === 5 ? 45 : null
          })
        }
        parts[(i + part) % sessions].push({ exercise_template_id: 'fixture-' + i, title: lifts[i], sets })
      }
    }
    parts.forEach((exercises, i) => {
      const day = plusDays(log.start, week * 7 + i * 2)
      log.add({ id: 'sample-' + day, exercises, start_time: day + 'T12:00:00' })
    })
  }
  return log.finish()
}
