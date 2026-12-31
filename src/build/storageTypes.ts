import Sequelize, { ModelAttributeColumnOptions } from 'sequelize'
import { SGSchema } from '../definition'
import type {
  BaseSGSchema,
  SGColumnFieldConfig,
  SGDataTypeConfig,
  SGTypeConfig,
  SGTypeContext
} from '../types'
import innerDataTypes from './dataType'

// The same column definitions are used by model registration and by the
// compatibility typeConfig() view exposed to GraphQL resolvers.
export const builtinColumns = {
  Id: { type: Sequelize.INTEGER },
  Integer: { type: Sequelize.INTEGER },
  Number: { type: Sequelize.DOUBLE },
  Boolean: { type: Sequelize.BOOLEAN },
  String: { type: Sequelize.STRING },
  Date: { type: Sequelize.DATE(6) },
  JSON: { type: Sequelize.JSON }
}

function reference(target: string): SGTypeConfig {
  return {
    name: target,
    columnOptions(schema, field, options) {
      const column = options.metadata?.column
      schema.belongsTo({
        [field]: {
          target,
          hidden: true,
          foreignField: field,
          foreignKey: {
            name: column?.field || field + 'Id',
            allowNull: options.nullable !== false
          },
          targetKey: column?.targetKey,
          onDelete:
            column?.constraints === undefined
              ? column?.onDelete || 'RESTRICT'
              : undefined,
          constraints: column?.constraints ?? true
        }
      })
      return null
    }
  }
}

export function resolveColumn(
  storage: SGTypeContext,
  typeName: string,
  schema: SGSchema,
  field: string,
  options: SGColumnFieldConfig
): ModelAttributeColumnOptions | null {
  const config = storage.typeConfig(typeName)
  if (!config) throw new Error(`Type "${typeName}" has not register.`)
  const column = config.columnOptions
  if (!column) throw new Error(`Column type of "${typeName}" is not supported.`)
  return typeof column === 'function' ? column(schema, field, options) : column
}

function dataType(
  data: SGDataTypeConfig,
  storage: SGTypeContext
): SGTypeConfig {
  const definition = data.definition
  return {
    name: data.name,
    description: data.description || data.name,
    columnOptions(schema, field, options) {
      const base = definition.type
        ? resolveColumn(storage, definition.type, schema, field, options)
        : { type: definition.enum ? Sequelize.STRING(191) : Sequelize.JSON }
      return (
        base && { ...base, ...data.columnOptions, ...options.metadata?.column }
      )
    }
  }
}

export function buildStorageTypes(
  types: SGTypeConfig[],
  dataTypes: SGDataTypeConfig[],
  schemas: BaseSGSchema[]
): SGTypeContext {
  const byName = new Map<string, SGTypeConfig>()
  const storage: SGTypeContext = {
    typeConfig(name) {
      const existing = byName.get(name)
      if (existing) return existing
      if (
        (name.startsWith('[') && name.endsWith(']')) ||
        name.startsWith('_Union_')
      ) {
        return { name, columnOptions: builtinColumns.JSON }
      }
      return null
    }
  }
  for (const schema of schemas) {
    if (schema instanceof SGSchema)
      byName.set(schema.name, reference(schema.name))
  }
  for (const [name, columnOptions] of Object.entries(builtinColumns)) {
    byName.set(name, { name, columnOptions })
  }
  for (const type of types) byName.set(type.name, type)
  for (const data of [...innerDataTypes, ...dataTypes]) {
    byName.set(data.name, dataType(data, storage))
  }
  return storage
}
