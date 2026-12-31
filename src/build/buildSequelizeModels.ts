import Sequelize, {
  ForeignKeyOptions,
  Model,
  ModelAttributeColumnOptions,
  ModelStatic
} from 'sequelize'
import { SGSchema } from '../definition/SGSchema'
import staticsMethods from './modelStaticsMethod'
import { resolveColumn } from './storageTypes'
import { BaseSGSchema, SGContext, SGModelCtrl, SGTypeContext } from '../types'

function toSequelizeModel(
  sequelize: Sequelize.Sequelize,
  schema: SGSchema,
  context: SGContext,
  storage: SGTypeContext
): ModelStatic<Model> {
  const dbDefinition: { [key: string]: ModelAttributeColumnOptions } = {}

  // Preserve Sequelize's generated columns, including configured timestamp
  // names. The schema plugins also expose these as GraphQL fields.
  const defaults = (
    sequelize as Sequelize.Sequelize & { options: Sequelize.Options }
  ).options.define
  const table = { ...defaults, ...schema.options.tableOptions }
  const generated = new Set(['id'])
  if (table.version) {
    generated.add(typeof table.version === 'string' ? table.version : 'version')
  }
  if (table.timestamps !== false) {
    for (const key of ['createdAt', 'updatedAt', 'deletedAt'] as const) {
      if (key === 'deletedAt' && !table.paranoid) continue
      const column = table[key]
      if (column !== false)
        generated.add(typeof column === 'string' ? column : key)
    }
  }

  const primaryKey = schema.options.tableOptions?.primaryKey
  if (primaryKey) {
    dbDefinition.id = {
      field: primaryKey.field,
      type: primaryKey.type,
      defaultValue: primaryKey.defaultValue,
      primaryKey: true,
      autoIncrement: primaryKey.autoIncrement
    }
  }

  Object.entries(schema.config.fields).forEach(([key, value]) => {
    if (generated.has(key)) return

    let columnOptions: ModelAttributeColumnOptions | null | undefined = null

    if (value.enum) {
      columnOptions = {
        type: Sequelize.STRING(191)
      }
    } else if (value.elements) {
      columnOptions = {
        type: Sequelize.JSON
      }
    } else if (value.type) {
      columnOptions = resolveColumn(storage, value.type, schema, key, value)
    } else {
      columnOptions = {
        type: Sequelize.JSON
      }
    }
    if (columnOptions) {
      dbDefinition[key] = {
        ...columnOptions,
        allowNull: value.nullable !== false,
        ...(value.metadata?.column || {})
      }
    }
  })
  // A mapped foreign key keeps its public <field>Id alias. Register it
  // before define() so no post-initialization attribute mutation is required.
  Object.values(schema.config.associations.belongsTo).forEach((config) => {
    const alias = config.foreignField && config.foreignField + 'Id'
    const foreignKey = config.foreignKey
    const name = typeof foreignKey === 'string' ? foreignKey : foreignKey?.name
    if (alias && name && name !== alias) {
      // Keep the physical attribute before the alias, as in the original
      // association-first definition. Both resolve to the same database column.
      const target = context.schemas[config.target]
      const keyType =
        target instanceof SGSchema
          ? target.options.tableOptions?.primaryKey?.type
          : undefined
      dbDefinition[name] ??= { type: keyType ?? Sequelize.INTEGER }
      dbDefinition[alias] = { type: Sequelize.INTEGER, field: name }
    }
  })
  return sequelize.define(
    schema.name,
    dbDefinition,
    schema.options.tableOptions
  )
}

function buildModelAssociations(
  schemas: Array<SGSchema>,
  models: {
    [id: string]: SGModelCtrl
  }
) {
  const schemaMap: { [name: string]: BaseSGSchema } = {}
  schemas.forEach((schema) => (schemaMap[schema.name] = schema))

  const getForeignKey = (config: {
    target: string
    foreignKey?: string | ForeignKeyOptions
    foreignField?: string
  }) => {
    if (config.foreignKey) {
      return config.foreignKey
    } else if (config.foreignField) {
      const schema = schemaMap[config.target]
      const field = schema?.config.fields[config.foreignField]
      if (field) {
        return field.metadata?.column?.field || config.foreignField + 'Id'
      }
    }
    return config.foreignField + 'Id'
  }
  for (const schema of schemas) {
    Object.entries(schema.config.associations.hasMany).forEach(
      ([key, config]) => {
        models[schema.name].hasMany(models[config.target], {
          ...config,
          as: key,
          foreignKey: getForeignKey(config)
        })
      }
    )

    Object.entries(schema.config.associations.belongsToMany).forEach(
      ([key, config]) => {
        models[schema.name].belongsToMany(models[config.target], {
          ...config,
          as: key,
          foreignKey: getForeignKey(config),
          // through: config.through && {...config.through, model: models[config.through.model]}
          through: config.through
        })
      }
    )

    Object.entries(schema.config.associations.hasOne).forEach(
      ([key, config]) => {
        models[schema.name].hasOne(models[config.target], {
          ...config,
          as: key,
          foreignKey: getForeignKey(config)
        })
      }
    )

    Object.entries(schema.config.associations.belongsTo).forEach(
      ([key, config]) => {
        const foreignKey = getForeignKey(config)
        models[schema.name].belongsTo(models[config.target], {
          ...config,
          as: key,
          foreignKey: foreignKey,
          targetKey: config.targetKey || 'id'
        })
      }
    )
  }
}

export default (
  sequelize: Sequelize.Sequelize,
  schemas: Array<SGSchema>,
  context: SGContext,
  storage: SGTypeContext = context
): Array<SGModelCtrl> => {
  const result: {
    [id: string]: SGModelCtrl
  } = {}
  for (const schema of schemas) {
    if (result[schema.name]) {
      throw new Error(`Schema ${schema.name} already define.`)
    }
    const model = toSequelizeModel(
      schema.sequelize || sequelize,
      schema,
      context,
      storage
    )
    Object.assign(model, {
      sgSchema: schema,
      ...staticsMethods,
      ...schema.config.statics,
      getSGContext: () => context
    })
    Object.assign(model.prototype, {
      getSGContext: () => context,
      _fieldType: schema.name,
      ...schema.config.methods
    })
    result[schema.name] = model as SGModelCtrl
  }
  buildModelAssociations(schemas, result)
  return Object.values(result)
}
