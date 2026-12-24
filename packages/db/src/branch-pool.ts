export interface BranchPoolOptions<T> {
  maxOpen: number;
  idleTtlMs: number;
  factory: (branch: string) => Promise<T>;
  onEvict: (branch: string, value: T) => Promise<void> | void;
}

interface PoolEntry<T> {
  value: T;
  lastAccess: number;
}

export class BranchPool<T> {
  private readonly entries = new Map<string, PoolEntry<T>>();
  private readonly pending = new Map<string, Promise<T>>();
  private readonly maxOpen: number;
  private readonly idleTtlMs: number;
  private readonly factory: (branch: string) => Promise<T>;
  private readonly onEvict: (branch: string, value: T) => Promise<void> | void;

  constructor(opts: BranchPoolOptions<T>) {
    if (opts.maxOpen < 1) {
      throw new Error("BranchPool maxOpen must be at least 1");
    }
    this.maxOpen = opts.maxOpen;
    this.idleTtlMs = opts.idleTtlMs;
    this.factory = opts.factory;
    this.onEvict = opts.onEvict;
  }

  get size(): number {
    return this.entries.size;
  }

  keys(): string[] {
    return Array.from(this.entries.keys());
  }

  async get(branch: string): Promise<T> {
    const existing = this.entries.get(branch);
    if (existing) {
      // Refresh LRU position by deleting and re-inserting at the end
      this.entries.delete(branch);
      existing.lastAccess = Date.now();
      this.entries.set(branch, existing);
      return existing.value;
    }

    const inflight = this.pending.get(branch);
    if (inflight) {
      return inflight;
    }

    const promise = (async () => {
      try {
        await this.pruneIdle();
        while (this.entries.size >= this.maxOpen) {
          const oldestKey = this.entries.keys().next().value;
          if (oldestKey === undefined) break;
          await this.delete(oldestKey);
        }
        const value = await this.factory(branch);
        this.entries.set(branch, { value, lastAccess: Date.now() });
        return value;
      } finally {
        this.pending.delete(branch);
      }
    })();

    this.pending.set(branch, promise);
    return promise;
  }

  async delete(branch: string): Promise<boolean> {
    const entry = this.entries.get(branch);
    if (!entry) return false;
    this.entries.delete(branch);
    await this.onEvict(branch, entry.value);
    return true;
  }

  async pruneIdle(now: number = Date.now()): Promise<string[]> {
    if (this.idleTtlMs <= 0) return [];
    const evicted: string[] = [];
    for (const [branch, entry] of Array.from(this.entries.entries())) {
      if (now - entry.lastAccess >= this.idleTtlMs) {
        this.entries.delete(branch);
        await this.onEvict(branch, entry.value);
        evicted.push(branch);
      }
    }
    return evicted;
  }

  async closeAll(): Promise<void> {
    const items = Array.from(this.entries.entries());
    this.entries.clear();
    for (const [branch, entry] of items) {
      await this.onEvict(branch, entry.value);
    }
  }
}
