import { SGCacheManager } from './SGCacheManager'

class ExpiringValue {
  constructor(
    readonly value: any,
    readonly expiresAt: number
  ) {}
}

// Glob syntax used by SGCacheManager.del, including ranges and negated sets.
function glob(pattern: string) {
  const source = pattern.replace(
    /\[\^?[^\]]+\]|[.*+?^${}()|[\]\\]/g,
    (token) => {
      if (token === '*') return '.*'
      if (token === '?') return '.'
      if (token.length > 1) return token
      return '\\' + token
    }
  )
  return new RegExp('^' + source + '$')
}

// Map iteration order is least recently used to most recently used.
class LruMap<K, V> extends Map<K, V> {
  constructor(public limit: number) {
    super()
  }

  get(key: K): V | undefined {
    if (!super.has(key)) return undefined
    const value = super.get(key) as V
    super.delete(key)
    super.set(key, value)
    return value
  }

  set(key: K, value: V): this {
    super.delete(key)
    super.set(key, value)
    while (this.size > 0 && this.size > this.limit) {
      super.delete(this.keys().next().value as K)
    }
    return this
  }
}

export class LruCacheManager extends SGCacheManager {
  cacheMap: LruMap<string, any>

  constructor(limit: number = 1000) {
    super()
    this.cacheMap = new LruMap<string, any>(limit)
  }

  async get(key: any) {
    const entry = this.cacheMap.get(key)
    if (!(entry instanceof ExpiringValue)) return entry
    if (Date.now() < entry.expiresAt) return entry.value
    this.cacheMap.delete(key)
    return undefined
  }

  // Positive TTLs use seconds. No timer or auxiliary map survives LRU eviction.
  async set(key: any, value: any, expire?: any) {
    this.cacheMap.set(
      key,
      expire && expire > 0
        ? new ExpiringValue(value, Date.now() + expire * 1000)
        : value
    )
  }

  async del(pattern: any) {
    const matches = glob(String(pattern))
    let count = 0
    for (const [key] of this.cacheMap) {
      if (matches.test(key)) {
        this.cacheMap.delete(key)
        count++
      }
    }
    return count
  }
}
