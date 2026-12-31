import { createPluginOptions } from './buildPlugins'
import { SGBuildConfig, SGBuildOptions, SGPluginConfig } from '../types'
import { BaseSGSchema } from '../definition/BaseSGSchema'

export default (
  schemas: Array<BaseSGSchema>,
  plugins: Array<SGPluginConfig>,
  config: SGBuildConfig,
  buildOptions: SGBuildOptions,
  pluginOptions = createPluginOptions()
) => {
  const result: {
    [key: string]: BaseSGSchema
  } = {}

  const schemaMap: { [name: string]: BaseSGSchema } = {}
  schemas.forEach((schema) => (schemaMap[schema.name] = schema))

  const defaultOptions = buildOptions.defaultPlugin || {}
  plugins.forEach((plugin) => {
    for (const schema of schemas) {
      const options = pluginOptions(schema, plugin, defaultOptions)
      if (options != null && options.enable && plugin.applyToSchema) {
        plugin.applyToSchema(schema, options, schemaMap, config)
      }
    }
  })
  schemas.forEach((schema) => {
    result[schema.name] = schema
  })
  return result
}
