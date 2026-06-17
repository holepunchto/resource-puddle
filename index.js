const DEFAULT_GC_INTERVAL = 5000

module.exports = class ResourcePuddle {
  constructor({ open, gc, gcInterval = DEFAULT_GC_INTERVAL, gcIdleTicks = 4 } = {}) {
    this._openFn = open || passthrough
    this._gcFn = gc || noop

    this.gcInterval = gcInterval
    this.gcIdleTicks = gcIdleTicks
    this.destroyed = false

    this.resources = new Map() // id -> entry
    this._idle = new Set() // entries with refs === 0 awaiting collection

    this._timer = null
    this._gcing = null
  }

  get size() {
    return this.resources.size
  }

  // Number of resources currently idle (released, not yet collected)
  get idle() {
    return this._idle.size
  }

  // Synchronous returns the resource right away
  open(id, ...args) {
    if (this.destroyed) throw new Error('Puddle is destroyed')

    const existing = this.resources.get(id)

    if (existing !== undefined) {
      existing.idleTicks = 0
      existing.refs++
      this._idle.delete(existing)
      return existing.value
    }

    const value = this._openFn(id, ...args)
    const entry = { id, value, refs: 1, idleTicks: 0 }

    this.resources.set(id, entry)
    this._ensureTimer()

    return value
  }

  // Synchronous: just lowers the counter. Idle resources are collected later by gc
  release(id) {
    const entry = this.resources.get(id)

    if (entry === undefined) throw new Error('Resource is not open: ' + id)
    if (entry.refs === 0) throw new Error('Resource is already released: ' + id)

    entry.refs--

    if (entry.refs > 0) return

    entry.idleTicks = 0
    this._idle.add(entry)
  }

  gc() {
    if (this._gcing !== null) return this._gcing
    this._gcing = gc(this)
      .catch(noop)
      .finally(() => {
        this._gcing = null
      })
    return this._gcing
  }

  async destroy() {
    if (this.destroyed) return
    this.destroyed = true

    if (this._timer !== null) {
      clearInterval(this._timer)
      this._timer = null
    }

    if (this._gcing !== null) await this._gcing

    const collect = [...this.resources.values()]
    this.resources.clear()
    this._idle.clear()

    if (collect.length > 0) await this._gcFn(collect.map(toValue), true)
  }

  // Stop the gc timer. Resources still ref count and go idle, they just won't
  // be collected until gc is resumed (or gc() is called manually).
  pauseGC() {
    if (this._timer === null) return
    clearInterval(this._timer)
    this._timer = null
  }

  resumeGC() {
    this._ensureTimer()
  }

  _ensureTimer() {
    if (this._timer !== null || this.destroyed || !(this.gcInterval > 0)) return
    this._timer = setInterval(this._ontimer.bind(this), this.gcInterval)
    if (typeof this._timer.unref === 'function') this._timer.unref()
  }

  _ontimer() {
    this.gc()
  }
}

async function gc(self) {
  // collect everything that has stayed idle for gcIdleTicks consecutive ticks
  const collect = []

  for (const entry of self._idle) {
    if (entry.refs !== 0) {
      // revived but not removed, shouldn't happen
      self._idle.delete(entry)
      continue
    }

    if (++entry.idleTicks < self.gcIdleTicks) continue

    self._idle.delete(entry)
    self.resources.delete(entry.id)
    collect.push(entry)
  }

  if (collect.length > 0) {
    await self._gcFn(collect.map(toValue))
  }
}

function toValue(entry) {
  return entry.value
}

function passthrough(id) {
  return id
}

function noop() {}
