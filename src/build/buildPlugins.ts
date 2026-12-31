import innerPlugins from '../plugin'
import {
  BaseSGSchema,
  SGPluginConfig,
  SGPluginOptionsMap,
  SGPluginOptions
} from '../types'

export function createPluginOptions() {
  const byPlugin = new Map<SGPluginConfig, Map<BaseSGSchema, SGPluginOptions>>()
  return function pluginOptions(
    schema: BaseSGSchema,
    plugin: SGPluginConfig,
    defaults: SGPluginOptionsMap
  ) {
    const local = schema.options?.plugin?.[plugin.name]
    if (local !== undefined) return local
    if (defaults[plugin.name] !== undefined) return defaults[plugin.name]
    if (typeof plugin.defaultOptions !== 'function')
      return plugin.defaultOptions
    let bySchema = byPlugin.get(plugin)
    if (!bySchema) {
      bySchema = new Map()
      byPlugin.set(plugin, bySchema)
    }
    if (!bySchema.has(schema))
      bySchema.set(schema, plugin.defaultOptions(schema))
    return bySchema.get(schema)
  }
}

export default (plugins: Array<SGPluginConfig>): Array<SGPluginConfig> => {
  return [
    ...innerPlugins.map((plugin) => {
      return { ...plugin }
    }),
    ...plugins
  ].sort((p1, p2) => {
    const p1n = p1.priority || 0
    const p2n = p2.priority || 0
    if (p1n < p2n) {
      return 1
    } else if (p1n > p2n) {
      return -1
    } else {
      return 0
    }
  })
}
