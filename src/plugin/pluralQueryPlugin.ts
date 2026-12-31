import _ from 'lodash'
import Sequelize from 'sequelize'
import arrayContains from './arrayContains'
import StringHelper from '../utils/names'
import {
  SGContext,
  SGColumnFieldConfig,
  SGHookOptionsMap,
  SGInputFieldConfig,
  SGInputFieldConfigMap,
  SGPluginConfig,
  SGPluginOptions
} from '../types'
import { BaseSGSchema } from '../definition/BaseSGSchema'

type QueryOption = { where: any; bind: unknown[]; attributes: string[] }

// Sequelize 6 also scans quoted strings for $parameters whenever bind is set.
// Keep literal dollar signs in data, including when combined with JSON_CONTAINS.
function comparison(op: string, operand: any, bind: unknown[]) {
  const parameter = (value: unknown) =>
    typeof value === 'string' && value.includes('$')
      ? Sequelize.literal('$' + bind.push(value))
      : value
  if (typeof operand === 'string' && operand.includes('$')) {
    if (op === 'startsWith')
      return { [Sequelize.Op.like]: parameter(operand + '%') }
    if (op === 'endsWith')
      return { [Sequelize.Op.like]: parameter('%' + operand) }
    if (op === 'substring')
      return { [Sequelize.Op.like]: parameter('%' + operand + '%') }
  }
  const value = Array.isArray(operand)
    ? operand.map(parameter)
    : parameter(operand)
  return { [Sequelize.Op[op]]: value }
}

const getSearchFields = (
  additionFields: SGInputFieldConfigMap,
  schema: BaseSGSchema,
  schemas: { [name: string]: BaseSGSchema },
  betweenAsList = false
) => {
  const isModelType = (fieldOptions: SGInputFieldConfig) =>
    fieldOptions.type && schemas[fieldOptions.type] != null

  const advanceType = (options: SGInputFieldConfig): SGInputFieldConfig => {
    if (options.elements) {
      return {
        properties: {
          contains: options.elements
        }
      }
    } else if (options.type === 'Boolean') {
      return options
    }

    const aType: SGInputFieldConfigMap = {
      ne: options,
      eq: options,
      in: {
        elements: options
      },
      notIn: {
        elements: options
      }
    }
    if (
      options.type === 'Number' ||
      options.type === 'Integer' ||
      options.type === 'Date'
    ) {
      aType.gt = options
      aType.gte = options
      aType.lt = options
      aType.lte = options
      const range = { elements: options }
      aType.betweenRange = range
      aType.notBetweenRange = range
      aType.between = betweenAsList ? range : options
      aType.notBetween = betweenAsList ? range : options
    }
    if (options.type === 'String') {
      aType.like = options
      aType.notLike = options
      aType.startsWith = options
      aType.endsWith = options
      aType.substring = options
      aType.regexp = options
      aType.notRegexp = options
    }
    return {
      properties: aType
    }
  }

  const searchFields: {
    [key: string]: {
      definition: SGInputFieldConfig
      mapper: (option: QueryOption, argValue: any, context: SGContext) => void
    }
  } = {}
  _.forOwn(
    {
      id: { type: schema.name + 'Id' } as SGColumnFieldConfig,
      ...schema.config.fields,
      ...additionFields
    },
    (value, key: string) => {
      if (isModelType(value)) {
        if (!key.endsWith('Id')) {
          key = key + 'Id'
        }
      }
      if (
        value.metadata?.graphql?.hidden !== true &&
        value.metadata?.graphql?.searchable !== false
      ) {
        if (value.metadata?.graphql?.mapper) {
          //自定义mapper不需要扩展查询类型
          searchFields[key] = {
            definition: {
              ...value,
              nullable: true,
              metadata: { description: value.metadata?.description }
            },
            mapper: value.metadata?.graphql?.mapper
          }
        } else {
          searchFields[key] = {
            definition: advanceType({
              ...value,
              nullable: true,
              metadata: { description: value.metadata?.description }
            }),
            mapper(option, argValue, sgContext) {
              if (argValue === undefined) return
              const conditions = (option.where[Sequelize.Op.and] ??= [])
              if (argValue == null || typeof argValue === 'boolean') {
                conditions.push({ [key]: argValue })
                return
              }

              for (const op of Object.keys(argValue)) {
                const operand = argValue[op]
                if (op === 'contains') {
                  conditions.push(
                    arrayContains(
                      sgContext.models[schema.name],
                      key,
                      operand,
                      option.bind
                    )
                  )
                } else if (
                  op === 'betweenRange' ||
                  op === 'notBetweenRange' ||
                  op === 'between' ||
                  op === 'notBetween'
                ) {
                  // The legacy scalar is a closed range with equal endpoints.
                  const legacy =
                    !betweenAsList && (op === 'between' || op === 'notBetween')
                  const pair = legacy ? [operand, operand] : operand
                  if (
                    !Array.isArray(pair) ||
                    pair.length !== 2 ||
                    pair.some((v) => v == null)
                  ) {
                    throw new Error(
                      `${key}.${op} requires two non-null endpoints`
                    )
                  }
                  const operator = op.startsWith('not')
                    ? Sequelize.Op.notBetween
                    : Sequelize.Op.between
                  conditions.push({ [key]: { [operator]: pair } })
                } else {
                  conditions.push({
                    [key]: comparison(op, operand, option.bind)
                  })
                }
              }
            }
          }
        }
      }
    }
  )
  return searchFields
}

type PluralQueryOptions = SGPluginOptions & {
  /** Opt in to list arguments for the existing between and notBetween fields. */
  betweenAsList?: boolean
  name?: string
  conditionFields?: SGInputFieldConfigMap
  hookOptions?: SGHookOptionsMap
}

declare module '../types' {
  export interface SGPluginOptionsMap {
    pluralQuery?: PluralQueryOptions
  }
}

export default {
  name: 'pluralQuery',
  defaultOptions: {
    enable: false
  },
  priority: 0,
  description: 'Gen `plural query` for Schema',
  applyToSchema: function pluralQuery(schema, options, schemas): void {
    const searchFields = getSearchFields(
      options.conditionFields || {},
      schema,
      schemas,
      options.betweenAsList
    )

    const { enable, ...config } = options

    schema.queries({
      [`${StringHelper.toInitialLowerCase(config.name || schema.name + 's')}`]:
        {
          hookOptions: config.hookOptions,
          output: { type: schema.name + 'Connection' },
          input: {
            ...(_.keys(searchFields).length > 0
              ? {
                  condition: {
                    elements: {
                      properties: _.mapValues(searchFields, (fieldConfig) => {
                        const { mapper, definition } = fieldConfig
                        return definition
                      })
                    },
                    metadata: {
                      description: 'Query Condition'
                    }
                  }
                }
              : {}),
            sort: {
              elements: {
                properties: {
                  field: {
                    enum: _.keys(searchFields)
                  },
                  order: {
                    enum: ['ASC', 'DESC']
                  }
                }
              },
              metadata: {
                description: 'Define the sort field'
              }
            }
          },
          resolve: async function (args, context, info, sgContext) {
            const dbModel = sgContext.models[schema.name]

            const { sort, condition } = args
            const order = (sort ?? []).map((item) => {
              if (!item?.field) throw new Error('sort.field is required')
              return [item.field, item.order ?? 'ASC']
            })
            const queryOption: QueryOption = {
              where: {},
              bind: [],
              attributes: []
            }

            if (condition && condition.length > 0) {
              const where = queryOption.where
              for (const c of condition) {
                if (c == null) throw new Error('condition cannot contain null')
                queryOption.where = {}
                for (const key of _.keys(searchFields)) {
                  await searchFields[key].mapper(queryOption, c[key], sgContext)
                }
                if (queryOption.where[Sequelize.Op.and]) {
                  where[Sequelize.Op.or] = where[Sequelize.Op.or] || []
                  where[Sequelize.Op.or].push({
                    [Sequelize.Op.and]: queryOption.where[Sequelize.Op.and]
                  })
                }
              }
              queryOption.where = where
            }

            return dbModel.resolveRelayConnection({
              pagination: args,
              selectionInfo: info,
              where: queryOption.where,
              bind: queryOption.bind,
              attributes: queryOption.attributes,
              order
            })
          }
        }
    })
  }
} as SGPluginConfig<PluralQueryOptions>
