import type { Sequelize } from 'sequelize'
import { compileModels, SGModelPlan } from '../core'
import {
  SGSchema,
  SGContext,
  SGBuildConfig,
  SGBuildOptions,
  SGTypeContext,
  SGPluginConfig,
  SGModelCtrl
} from '../types'
import applyPluginsToSchemas from './applyPluginsToSchemas'
import applyPluginsToModels from './applyPluginsToModels'
import buildPlugins, { createPluginOptions } from './buildPlugins'
import buildSequelizeModels from './buildSequelizeModels'
import buildServices from './buildServices'
import { buildStorageTypes } from './storageTypes'

export interface RegisterModelsOptions {
  sequelize: Sequelize
  plan: SGModelPlan
  plugins?: SGPluginConfig[]
}

export const registration = Symbol('model registration')
export type SGModelRegistry = SGContext & {
  readonly [registration]: SGModelPlan & {
    storage: SGTypeContext
    extraPlugins: SGPluginConfig[]
  }
}

// The legacy builder supplies the GraphQL type view before applyToModel,
// since existing plugins can read getSGContext().typeConfig() at that point.
export function initializeModels(
  sequelize: Sequelize,
  plan: SGModelPlan,
  prepareTypes?: (registry: SGModelRegistry) => void
): SGModelRegistry {
  const { config, options } = plan
  const schemas = config.schemas || []
  const plugins = buildPlugins(config.plugins || [])
  const pluginOptions = createPluginOptions()
  const schemaMap = applyPluginsToSchemas(
    schemas,
    plugins,
    config,
    options,
    pluginOptions
  )
  const storage = buildStorageTypes(
    config.types || [],
    config.dataTypes || [],
    schemas
  )
  const registry = {
    sequelize,
    schemas: schemaMap,
    models: {},
    services: {},
    typeConfig: storage.typeConfig
  } as SGModelRegistry
  Object.defineProperty(registry, registration, {
    value: { config, options, storage, extraPlugins: [] }
  })
  prepareTypes?.(registry)

  registry.models = applyPluginsToModels(
    buildSequelizeModels(
      sequelize,
      schemas.filter((s): s is SGSchema => s instanceof SGSchema),
      registry,
      storage
    ),
    plugins,
    options.defaultPlugin || {},
    pluginOptions
  )
  registry.services = buildServices(config.services || [], registry)
  return registry
}

function registerFresh(sequelize: Sequelize, plan: SGModelPlan) {
  const models = (plan.config.schemas || []).filter(
    (s): s is SGSchema => s instanceof SGSchema
  )
  for (const schema of models) {
    if ((schema.sequelize || sequelize).isDefined(schema.name)) {
      throw new Error(
        `Model "${schema.name}" is already registered on this connection.`
      )
    }
  }
  try {
    return initializeModels(sequelize, plan)
  } catch (error) {
    // Do not leave a half-registered model behind if another column or plugin
    // fails. Only detach models created for this attempt, never drop tables.
    for (const schema of models) {
      const db = schema.sequelize || sequelize
      const model = db.models[schema.name] as SGModelCtrl | undefined
      if (model?.sgSchema === schema) db.modelManager.removeModel(model)
    }
    throw error
  }
}

const registrations = new WeakMap<
  Sequelize,
  WeakMap<SGModelPlan, SGModelRegistry>
>()

/** Apply plugins and register a plan once per connection, without building a GraphQL schema. */
export function registerModels({
  sequelize,
  plan,
  plugins
}: RegisterModelsOptions) {
  let registered = registrations.get(sequelize)
  if (!registered) {
    registered = new WeakMap()
    registrations.set(sequelize, registered)
  }
  const existing = registered.get(plan)
  if (existing) {
    if (plugins) {
      const installed = existing[registration].extraPlugins
      if (
        installed.length !== plugins.length ||
        plugins.some((p, i) => installed[i] !== p)
      ) {
        throw new Error('Cannot change plugins after registering models.')
      }
    }
    return existing
  }
  // Plugins and association discovery can mutate schemas, so each connection
  // gets a private working copy.
  const copy = compileModels(plan.config, plan.options)
  if (plugins)
    copy.config.plugins = [...(copy.config.plugins || []), ...plugins]
  const registry = registerFresh(sequelize, copy)
  registry[registration].extraPlugins = plugins?.slice() || []
  registered.set(plan, registry)
  return registry
}

export function buildModelContext(
  sequelize: Sequelize,
  config: SGBuildConfig,
  options: SGBuildOptions = {}
) {
  return registerFresh(sequelize, compileModels(config, options))
}
