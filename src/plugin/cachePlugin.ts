import { SGPluginConfig, SGPluginOptions } from '../types'
import { onModelWrite } from '../build/modelStaticsMethod/requestCache'
import { LruCacheManager, SGCacheManager } from './cache'
import Cache from './cache/Cache'

type CacheOptions = SGPluginOptions & {
  prefix?: string
  cacheManager?: SGCacheManager
  /** Built-in LRU cache lifetime in seconds. Zero or omitted disables expiry. */
  expire?: number
}

declare module '../types' {
  export interface SGPluginOptionsMap {
    cache?: CacheOptions
  }
}

export default {
  name: 'cache',
  defaultOptions: {
    prefix: 'SG',
    enable: true
  },
  priority: 999,
  description: 'Support cache with dataLoader',
  applyToModel: function (model, options, models) {
    const self = this
    if (self.cacheManager == null) {
      self.cacheManager = options?.cacheManager || new LruCacheManager()
    }

    const cache = new Cache({
      prefix: options.prefix || 'SG',
      cacheManger: options.cacheManager || self.cacheManager,
      model: model,
      expire: options.expire
    })

    Object.assign(model, {
      withCache: () => cache,
      clearCache: () => cache.clear()
    })

    onModelWrite(model, () => cache.clear())
  }
} as SGPluginConfig<CacheOptions>
