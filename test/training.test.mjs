import test from 'node:test'
import assert from 'node:assert/strict'
import { createSnapshot, compare, metricValue, plusDays, weekStart } from '../training.mjs'
import { sample } from '../sample.mjs'

const today = new Date(2026, 11, 29)
const row = (id, day, sets = [], template = 'lift') => ({
  id, start_time: day + 'T12:00:00',
  exercises: [{ title: 'Squat', exercise_template_id: template, sets }]
})

test('the sample has a deliberate gap and two absent rep counts', () => {
  const result = compare(sample())
  assert.deepEqual(result.blocks.map(b => b.value), [149, 200])
  assert.deepEqual(result.blocks.map(b => b.sessions), [15, 16])
  assert.deepEqual(result.blocks.map(b => b.reps), [137, 183])
  assert.deepEqual(result.blocks.map(b => b.weighted), [122, 165])
  assert.deepEqual(result.blocks.map(b => b.blank), [0, 2])
  assert.equal(result.weeks[3].day, '2026-10-26')
  assert.equal(result.weeks[3].sessions, 0)
  assert.deepEqual(result.matched[0].counts, [39, 62])
  assert.deepEqual(result.matched[0].reps, [270, 558])
})

test('whole local weeks cross year and daylight-saving boundaries', () => {
  assert.equal(weekStart(new Date(2027, 0, 3, 23, 59)), '2026-12-28')
  assert.equal(weekStart(new Date(2027, 0, 4)), '2027-01-04')
  assert.equal(plusDays('2026-03-02', 7), '2026-03-09')
  assert.equal(plusDays('2026-11-02', -7), '2026-10-26')
  const log = createSnapshot(today)
  for (const day of ['2026-09-06', '2026-09-07', '2026-12-27', '2026-12-28']) log.add(row(day, day))
  assert.deepEqual(log.finish().sessions.map(s => s.day), ['2026-09-07', '2026-12-27'])
  assert.equal(log.finish().currentWeek, 1)
})

test('same-name different templates and different exact weights stay separate', () => {
  const log = createSnapshot(today)
  const set = [{ weight_kg: 100, reps: 7 }]
  log.add(row('a', '2026-10-15', set))
  log.add(row('b', '2026-12-16', set, 'different'))
  log.add(row('c', '2026-12-17', [{ weight_kg: 100.001, reps: 7 }]))
  assert.equal(compare(log.finish()).matched.length, 0)
  log.add(row('d', '2026-12-18', [{ weight_kg: 100, reps: 10 }, { weight_kg: 100, reps: 0 }]))
  assert.deepEqual(compare(log.finish()).matched[0].means, [7, 5])
})

test('absent fields stay unknown and explicit zero survives', () => {
  const log = createSnapshot(today)
  log.add(row('a', '2026-12-19', [
    { type: 'warmup', reps: 10, weight_kg: 20 },
    { type: 'dropset', reps: 0, weight_kg: 60 },
    { type: 'failure', reps: 5, weight_kg: 0 },
    { reps: null, weight_kg: 30 },
    { reps: null, duration_seconds: 30 },
    { weight_kg: -10, reps: 3 }
  ]))
  const data = log.finish()
  const recent = compare(data, 6, 'volume').blocks[1]
  assert.deepEqual([recent.value, recent.usable, recent.working, recent.warmups, recent.timed, recent.blank],
    [0, 1, 5, 1, 1, 1])
  assert.equal(compare(data, 6, 'reps').blocks[1].value, 8)
  assert.equal(metricValue({ reps: null, kg: 30 }, 'volume'), null)
  assert.equal(metricValue({ reps: 0, kg: 30 }, 'volume'), 0)
})

test('dates, duplicate IDs and truncated windows stay auditable', () => {
  const log = createSnapshot(today)
  const item = row('id', '2026-09-22', [{ reps: 10, weight_kg: 35 }])
  log.add(item)
  log.add(item)
  const data = log.finish(true)
  assert.equal(data.sessions.length, 1)
  assert.equal(compare(data, 8).partial, true)
  assert.equal(compare(data, 4).partial, false)
  log.add({ id: 'nodate', start_time: null, exercises: [] })
  assert.equal(compare(log.finish()).partial, true)
  assert.equal(compare(createSnapshot(today).finish()).movements.length, 0)
})
