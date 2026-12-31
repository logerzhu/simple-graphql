// Keep this entry free of runtime imports from Sequelize, GraphQL and Relay.
import { cloneDeepWith, isPlainObject } from 'lodash'
import type {
  BaseSGSchema,
  SGBuildConfig,
  SGBuildOptions,
  SGDataTypeConfig,
  SGTypeConfig
} from './types'

export * from './definition'
export type {
  SGBuildConfig,
  SGBuildOptions,
  SGSchemaOptions,
  SGColumnFieldConfig,
  SGColumnFieldConfigMap,
  SGDataTypeConfig,
  SGTypeConfig,
  SGPluginConfig,
  SGPluginOptions,
  SGPluginOptionsMap
} from './types'

export interface SGModelPlan {
  readonly config: SGBuildConfig
  readonly options: SGBuildOptions
}

// Copy editable definitions, never clone handles such as connections, data
// type instances or plugin instances with private state.
function definitions<T>(input: T): T {
  return cloneDeepWith(input, (value) => {
    if (
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      !isPlainObject(value)
    )
      return value
    return undefined
  })
}

function copySchema(schema: BaseSGSchema): BaseSGSchema {
  return Object.assign(Object.create(Object.getPrototypeOf(schema)), schema, {
    config: definitions(schema.config),
    options: definitions(schema.options)
  })
}

/** Snapshot definitions for use on one or more independent connections. */
export function compileModels(
  config: SGBuildConfig,
  options?: SGBuildOptions
): SGModelPlan
export function compileModels(
  schemas: BaseSGSchema[],
  storageTypes?: (SGDataTypeConfig | SGTypeConfig)[]
): SGModelPlan
export function compileModels(
  config: SGBuildConfig | BaseSGSchema[],
  options: SGBuildOptions | (SGDataTypeConfig | SGTypeConfig)[] = {}
): SGModelPlan {
  if (Array.isArray(config)) {
    const types: SGTypeConfig[] = []
    const dataTypes: SGDataTypeConfig[] = []
    for (const type of Array.isArray(options) ? options : []) {
      if ('definition' in type) dataTypes.push(type)
      else types.push(type)
    }
    return compileModels({ schemas: config, types, dataTypes })
  }
  if (Array.isArray(options))
    throw new TypeError('Expected model build options')
  const names = new Set<string>()
  const schemas = (config.schemas || []).map((schema) => {
    if (names.has(schema.name))
      throw new Error(`Schema ${schema.name} already define.`)
    names.add(schema.name)
    return copySchema(schema)
  })
  // Named aliases must terminate. Relations between real entities may be cyclic.
  const aliases = new Map(
    (config.dataTypes || []).map((data) => [data.name, data.definition.type])
  )
  for (const name of aliases.keys()) {
    const path = new Set<string>()
    let current: string | undefined = name
    while (current && aliases.has(current)) {
      if (path.has(current))
        throw new Error(
          'Circular data type: ' + [...path, current].join(' -> ')
        )
      path.add(current)
      current = aliases.get(current)
    }
  }
  const { plugins, services, schemas: _schemas, ...definitionsOnly } = config
  return {
    config: {
      ...definitions(definitionsOnly),
      schemas,
      plugins: plugins?.slice(),
      services: services?.slice()
    },
    options: definitions(options)
  }
}
