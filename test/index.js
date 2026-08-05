const test = require('brittle')
const ResourcePuddle = require('../')

test('open is synchronous and returns the resource', function (t) {
  const pool = new ResourcePuddle({
    open: (id) => ({ id }),
    gcInterval: 0
  })

  const a = pool.open('a')

  t.alike(a, { id: 'a' })
  t.is(pool.size, 1)
  t.is(pool.idle, 0)
})

test('shared resource is opened once and ref counted', function (t) {
  let opens = 0

  const pool = new ResourcePuddle({
    open: (id) => {
      opens++
      return { id }
    },
    gcInterval: 0
  })

  const a1 = pool.open('a')
  const a2 = pool.open('a')

  t.is(opens, 1)
  t.is(a1, a2, 'same resource')
  t.is(pool.size, 1)
})

test('release lowers the counter, idle once it hits zero', function (t) {
  const pool = new ResourcePuddle({
    open: (id) => ({ id }),
    gcInterval: 0
  })

  pool.open('a')
  pool.open('a')

  pool.release('a')
  t.is(pool.idle, 0, 'still held')

  pool.release('a')
  t.is(pool.idle, 1, 'idle after last release')
  t.is(pool.size, 1, 'not collected yet')
})

test('gc collects idle resources after gcIdleTicks', async function (t) {
  const gced = []

  const pool = new ResourcePuddle({
    open: (id) => ({ id }),
    gc: (resources) => {
      gced.push(...resources)
    },
    gcInterval: 0,
    gcIdleTicks: 2
  })

  pool.open('a')
  pool.release('a')

  await pool.gc()
  t.is(gced.length, 0, 'survives the first tick')
  t.is(pool.size, 1)

  await pool.gc()
  t.is(gced.length, 1, 'collected on the second tick')
  t.is(pool.size, 0)
  t.alike(gced, [{ id: 'a' }])
})

test('only gc when fully released', async function (t) {
  const gced = []

  const pool = new ResourcePuddle({
    open: (id) => ({ id }),
    gc: (resources) => {
      gced.push(...resources)
    },
    gcInterval: 0,
    gcIdleTicks: 1
  })

  pool.open('a')
  pool.open('a')

  pool.release('a')
  await pool.gc()
  t.is(gced.length, 0, 'still held')

  pool.release('a')
  await pool.gc()
  t.is(gced.length, 1, 'collected after last release')
  t.is(pool.size, 0)
})

test('reopening an idle resource revives it and resets idleTicks', async function (t) {
  t.plan(2)

  const gced = []

  const pool = new ResourcePuddle({
    open: (id) => ({ id }),
    gc: (resources) => {
      gced.push(...resources)
    },
    gcInterval: 0,
    gcIdleTicks: 2
  })

  const first = pool.open('a')
  pool.release('a')

  await pool.gc() // idleTicks -> 1

  const again = pool.open('a') // revive, idleTicks -> 0
  t.is(again, first, 'same resource')

  pool.release('a')
  await pool.gc() // idleTicks -> 1 again, not collected
  t.is(gced.length, 0, 'idleTicks reset on revive')
})

test('gc collects everything idle in one batch', async function (t) {
  const batches = []

  const pool = new ResourcePuddle({
    open: (id) => ({ id }),
    gc: (resources) => {
      batches.push(resources.map((r) => r.id))
    },
    gcInterval: 0,
    gcIdleTicks: 1
  })

  pool.open('a')
  pool.open('b')
  pool.open('c')

  pool.release('a')
  pool.release('b')
  pool.release('c')

  await pool.gc()

  t.is(batches.length, 1, 'single batch')
  t.alike(batches[0].sort(), ['a', 'b', 'c'])
})

test('automatic gc on interval', function (t) {
  t.plan(2)

  const keepAlive = setInterval(noop, 1000)
  t.teardown(() => clearInterval(keepAlive))

  const pool = new ResourcePuddle({
    open: (id) => ({ id }),
    gc: (resources) => {
      t.alike(resources, [{ id: 'a' }], 'auto collected')
      t.is(pool.size, 0)
    },
    gcInterval: 10,
    gcIdleTicks: 1
  })

  pool.open('a')
  pool.release('a')
})

test('pause and resume gc', async function (t) {
  t.plan(3)

  const keepAlive = setInterval(noop, 1000)
  t.teardown(() => clearInterval(keepAlive))

  const pool = new ResourcePuddle({
    open: (id) => ({ id }),
    gc: (resources) => {
      t.alike(resources, [{ id: 'a' }], 'collected after resume')
      t.is(pool.size, 0)
    },
    gcInterval: 10,
    gcIdleTicks: 1
  })

  pool.open('a')
  pool.release('a')

  pool.pauseGC()

  // wait long enough that the timer would have collected it if it were running
  await new Promise((resolve) => setTimeout(resolve, 50))
  t.is(pool.size, 1, 'not collected while paused')

  pool.resumeGC() // timer fires and collects it
})

test('release errors', function (t) {
  const pool = new ResourcePuddle({
    open: (id) => ({ id }),
    gcInterval: 0
  })

  t.exception(() => pool.release('nope'), /not open/)

  pool.open('a')
  pool.release('a')

  t.exception(() => pool.release('a'), /already released/)
})

test('destroy gcs everything regardless of refs', async function (t) {
  const gced = []

  const pool = new ResourcePuddle({
    open: (id) => ({ id }),
    gc: (resources) => {
      gced.push(...resources.map((r) => r.id))
    },
    gcInterval: 0
  })

  pool.open('a') // still held
  pool.open('b')
  pool.release('b') // idle

  await pool.destroy()

  t.alike(gced.sort(), ['a', 'b'])
  t.is(pool.size, 0)
  t.is(pool.destroyed, true)
})

test('destroy gc gets destroy bool for fast shutdown', async function (t) {
  const gced = []

  const pool = new ResourcePuddle({
    open: (id) => ({ id }),
    gc: (resources, destroyed) => {
      if (destroyed) {
        gced.push(...resources.map((r) => r.id))
      }
    },
    gcInterval: 0
  })

  pool.open('a') // still held
  pool.open('b')
  pool.release('b') // idle

  await pool.destroy()

  t.alike(gced.sort(), ['a', 'b'])
  t.is(pool.size, 0)
  t.is(pool.destroyed, true)
})

test('open after destroy throws', async function (t) {
  const pool = new ResourcePuddle({
    open: (id) => ({ id }),
    gcInterval: 0
  })

  await pool.destroy()

  t.exception(() => pool.open('a'), /destroyed/)
})

test('a rejected open is retried once released, not cached', async function (t) {
  let attempts = 0

  const pool = new ResourcePuddle({
    open: (id) => {
      if (++attempts === 1) return Promise.reject(new Error('transient failure'))
      return Promise.resolve({ id })
    },
    gcInterval: 0
  })

  await t.exception(pool.open('a'), /transient failure/)
  pool.release('a') // the caller's error path releases, same as after a successful open

  t.is(pool.size, 0, 'the failed open is dropped once released')

  const again = await pool.open('a')
  t.alike(again, { id: 'a' }, 'the next open retries instead of replaying the rejection')
  t.is(attempts, 2)
  pool.release('a')
})

test('retry traffic gets fresh attempts, not replays of the first failure', async function (t) {
  let attempts = 0

  const pool = new ResourcePuddle({
    // a persistent fault: every attempt fails, each with its own error
    open: () => Promise.reject(new Error('open failure ' + ++attempts)),
    gcInterval: 0
  })

  for (let run = 1; run <= 3; run++) {
    t.is(pool.resources.has('a'), false, 'run ' + run + ' does not see a cached entry')
    await t.exception(
      pool.open('a'),
      new RegExp('open failure ' + run),
      'run ' + run + ' is a real attempt'
    )
    pool.release('a')
  }

  t.is(attempts, 3, 'every retry reached the open hook')
})

test('a failed open keeps ref counting while shared', async function (t) {
  const pool = new ResourcePuddle({
    open: () => Promise.reject(new Error('nope')),
    gcInterval: 0
  })

  const p1 = pool.open('a')
  const p2 = pool.open('a')
  t.is(p1, p2, 'both holders share the pending open')

  await t.exception(p1, /nope/)
  await t.exception(p2, /nope/)

  pool.release('a')
  t.is(pool.size, 1, 'still held by the other ref')

  pool.release('a')
  t.is(pool.size, 0, 'dropped after the final release')
})

test('a release before the open settles still drops the failure', async function (t) {
  let reject
  const pool = new ResourcePuddle({
    open: () => new Promise((resolve, rej) => (reject = rej)),
    gcInterval: 0
  })

  const pending = pool.open('a')
  pending.catch(noop)
  pool.release('a') // released while still loading, the abort shape

  reject(new Error('failed after release'))
  await Promise.resolve()

  t.is(pool.size, 0, 'dropped when the rejection lands on an idle entry')
  t.is(pool.idle, 0)
})

test('destroy does not hand failed opens to the gc hook', async function (t) {
  const gced = []

  const pool = new ResourcePuddle({
    open: (id) => {
      if (id === 'bad') return Promise.reject(new Error('nope'))
      return Promise.resolve({ id })
    },
    gc: (resources) => {
      gced.push(...resources)
    },
    gcInterval: 0
  })

  await pool.open('good')
  await t.exception(pool.open('bad'), /nope/) // still held: not yet dropped

  await pool.destroy()

  t.is(gced.length, 1, 'only the real resource reaches the gc hook')
  t.alike(await gced[0], { id: 'good' }, 'and it is the resource, not the failure')
})

test('open passes extra args to the open hook', function (t) {
  t.plan(1)

  const pool = new ResourcePuddle({
    open: (id, a, b) => {
      t.alike([id, a, b], ['a', 1, 2])
      return { id }
    },
    gcInterval: 0
  })

  pool.open('a', 1, 2)
})

function noop() {}
