import {
  invalidateReads,
  onModelWrite
} from './modelStaticsMethod/requestCache'
import { createPluginOptions } from './buildPlugins'
import { SGPluginConfig, SGPluginOptionsMap, SGModelCtrl } from '../types'

export default (
  models: Array<SGModelCtrl>,
  plugins: Array<SGPluginConfig>,
  defaultOptions: SGPluginOptionsMap,
  pluginOptions = createPluginOptions()
) => {
  const result: {
    [key: string]: SGModelCtrl
  } = {}

  plugins.forEach((plugin) => {
    if (!plugin.applyToModel) return
    for (const model of models) {
      const options = pluginOptions(model.sgSchema, plugin, defaultOptions)
      if (options != null && options.enable === true) {
        plugin.applyToModel(model, options, models)
      }
    }
  })
  models.forEach((model) => {
    if (!model.withCache) onModelWrite(model, () => invalidateReads(model))
    result[model.name] = model
  })
  return result
}
