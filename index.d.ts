type Awaitable<T> = T | Promise<T>

interface ResourcePuddleOptions<K, T> {
  /**
   * Open a resource for an id. Called once per id; receives the extra args
   * passed to `open(id, ...args)`. Whatever it returns is the resource.
   */
  open?: (id: K, ...args: any[]) => T
  /** Close a batch of idle resources collected on a gc tick. */
  gc?: (resources: T[]) => Awaitable<void>
  /**
   * How often to run the garbage collector, in ms. Set to 0 to disable the
   * timer and only gc manually. Defaults to 5000.
   */
  gcInterval?: number
  /**
   * How many consecutive gc ticks a resource must stay idle before it is
   * collected. Reset to 0 whenever it is reopened. Defaults to 4.
   */
  gcIdleTicks?: number
}

declare class ResourcePuddle<K = string, T = K> {
  constructor(options?: ResourcePuddleOptions<K, T>)

  gcInterval: number
  gcIdleTicks: number
  destroyed: boolean

  /** Number of resources currently tracked. */
  readonly size: number
  /** Number of resources currently idle (released, awaiting collection). */
  readonly idle: number

  /** Open a resource for `id`, incrementing its ref count, and return it. */
  open(id: K, ...args: any[]): T

  /** Decrement the ref count for `id`. Throws if not open or already released. */
  release(id: K): void

  /** Run the garbage collector now. */
  gc(): Promise<void>

  /** Stop the gc timer and garbage collect everything that is left. */
  destroy(): Promise<void>

  /** Stop the automatic gc timer. */
  pauseGC(): void

  /** Restart the automatic gc timer after a `pauseGC()`. */
  resumeGC(): void
}

export = ResourcePuddle
