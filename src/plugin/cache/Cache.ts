import { randomUUID } from 'crypto'
import { CountOptions, FindOptions } from 'sequelize'
import { SGModel, SGModelCtrl } from '../../types'
import getFindOptionsKey, { bypassCache } from './getFindOptionsKey'
import getIncludeModeNames from './getIncludeModeNames'
import { invalidateReads } from '../../build/modelStaticsMethod/requestCache'
import dataToInstance from './dataToInstance'
import instanceToData from './instanceToData'
import { SGCacheManager } from './SGCacheManager'

export default class Cache<M extends SGModel> {
  prefix: string
  cacheManger: SGCacheManager
  model: SGModelCtrl
  expire?: number

  constructor(options: {
    prefix: string
    cacheManger: SGCacheManager
    model: SGModelCtrl
    expire?: number
  }) {
    // Encode literal prefix characters that have meaning in del() patterns.
    this.prefix = options.prefix.replace(
      /[%*?\[\]\\|]/g,
      (char) => '%' + char.charCodeAt(0).toString(16)
    )
    this.cacheManger = options.cacheManger
    this.model = options.model
    this.expire = options.expire
  }

  async isCacheValid(options: FindOptions | CountOptions = {}) {
    if (bypassCache(options)) return false
    // A decorator may prepend a namespace to the empty "do not cache" key.
    // Decide whether the options are representable before invoking an override.
    if (
      this.cacheManger.buildCacheKey !==
        SGCacheManager.prototype.buildCacheKey &&
      !getFindOptionsKey(this.model, options)
    )
      return false

    if (!options.include) return true
    const related = getIncludeModeNames(options)
    if (!related) return false
    const { models } = this.model.getSGContext()
    return related.every((name) => {
      const other = models[name]?.withCache?.()
      return (
        other instanceof Cache &&
        other.prefix === this.prefix &&
        other.cacheManger === this.cacheManger
      )
    })
  }

  private async read<T>(
    method: string,
    options: FindOptions | CountOptions | undefined,
    query: () => Promise<T>,
    serialize: (result: T) => unknown,
    restore: (data: any) => T
  ): Promise<T> {
    if (!(await this.isCacheValid(options))) return query()
    const manager = this.cacheManger
    const key = manager.buildCacheKey(this.model, method, options)
    if (!key) return query()
    const cacheKey = this.prefix + '|' + key
    const cached = await manager.get(cacheKey)
    if (cached !== undefined) return restore(cached)

    // Invalidation removes the marker too, so a concurrent read cannot put
    // an obsolete result back after a write.
    const lockKey = cacheKey + '$LOCK'
    const token = randomUUID()
    await manager.set(lockKey, token, 300)
    const result = await query()
    if ((await manager.get(lockKey)) === token) {
      await manager.set(cacheKey, serialize(result), this.expire)
    }
    return result
  }

  async findAll(options?: FindOptions): Promise<M[]> {
    return this.read<M[]>(
      'findAll',
      options,
      () => this.model.findAll(options) as Promise<M[]>,
      (rows) => rows.map(instanceToData),
      (rows) =>
        rows.map((row) => dataToInstance(row, this.model, options?.include))
    )
  }

  async findOne(options?: FindOptions): Promise<M | null> {
    return this.read<M | null>(
      'findOne',
      options,
      () => this.model.findOne(options) as Promise<M | null>,
      instanceToData,
      (row) => dataToInstance(row, this.model, options?.include) as M | null
    )
  }

  async count(options?: CountOptions): Promise<number> {
    return this.read<number>(
      'count',
      options,
      () => this.model.count(options),
      (count) => count,
      (count) => count
    )
  }

  async clear() {
    invalidateReads(this.model)
    await this.cacheManger.del(`${this.prefix}|*|${this.model.name}|*`)
  }
}
