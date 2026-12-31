import { LRUMap } from 'lru_map'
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

export class LruCacheManager extends SGCacheManager {
  cacheMap: LRUMap<string, any>

  constructor(limit: number = 1000) {
    super()
    this.cacheMap = new LRUMap<string, any>(limit)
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
