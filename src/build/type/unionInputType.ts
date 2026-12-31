import {
  createScalar,
  externalDefault,
  readInputLiteral
} from '../graphqlCompat'
import {
  coerceInputValue,
  GraphQLError,
  GraphQLInputObjectType,
  GraphQLInputType,
  GraphQLScalarType,
  GraphQLString,
  Kind
} from 'graphql'

const typeKey = 'variant'
const valueKey = 'value'

export default function unionInputType(options: {
  name: string
  inputValueTypes: {
    [key: string]: GraphQLInputType
  }
}): GraphQLScalarType {
  return createScalar(
    {
      name: options.name,
      coerceOutputValue(value) {
        return value
      },
      coerceInputValue(inputValue: any) {
        if (inputValue) {
          const type = inputValue[typeKey]
          if (!type) {
            throw new GraphQLError(
              `${options.name}(UnionInputType): Missing typeKey ${typeKey} property'`
            )
          }
          const valueType = options.inputValueTypes[type]
          if (!valueType) {
            throw new GraphQLError(
              `${options.name}(UnionInputType): Invalid inputType ${type}'`
            )
          }

          if (inputValue[valueKey] == null) {
            return {
              [typeKey]: inputValue[typeKey],
              [valueKey]: inputValue[valueKey]
            }
          }

          const value = coerceInputValue(inputValue[valueKey], valueType)
          if (value === undefined) {
            throw new GraphQLError(
              `${options.name}(UnionInputType): Invalid value for ${type}`
            )
          }
          return {
            [typeKey]: inputValue[typeKey],
            [valueKey]: value
          }
        }
      },
      coerceInputLiteral(ast, variables) {
        const variant =
          ast.kind === Kind.OBJECT
            ? ast.fields.find((field) => field.name.value === typeKey)?.value
            : undefined
        if (variant?.kind !== Kind.STRING || !variant.value) {
          throw new GraphQLError(
            `${options.name}(UnionInputType): Missing typeKey ${typeKey} property'`
          )
        }
        const type = variant.value
        const valueType = options.inputValueTypes[type]
        if (!valueType) {
          throw new GraphQLError(
            `${options.name}(UnionInputType): Invalid inputType ${type}'`
          )
        }
        const inputType = new GraphQLInputObjectType({
          name: options.name,
          fields: function () {
            return {
              [typeKey]: {
                type: GraphQLString
              },
              [valueKey]: {
                type: valueType
              }
            }
          }
        })
        return readInputLiteral(ast, inputType, variables)
      }
    },
    (input) => {
      if (
        !input ||
        typeof input !== 'object' ||
        !(typeKey in input) ||
        !(valueKey in input) ||
        typeof input[typeKey] !== 'string'
      )
        return input
      const type = options.inputValueTypes[input[typeKey]]
      if (!type || input[valueKey] == null) return input
      return { ...input, [valueKey]: externalDefault(type, input[valueKey]) }
    }
  )
}
