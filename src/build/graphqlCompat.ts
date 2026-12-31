import * as graphql from 'graphql'
import {
  ConstValueNode,
  GraphQLInputFieldConfig,
  GraphQLInputType,
  GraphQLScalarType,
  ValueNode
} from 'graphql'

type Variables = Readonly<Record<string, unknown>> | null
type ScalarConfig<Input, Output> = {
  name: string
  description?: string
  coerceOutputValue: (value: unknown) => Output
  coerceInputValue: (value: unknown) => Input
  coerceInputLiteral: (node: ValueNode, variables?: Variables) => Input
}

type LiteralAPI =
  | {
      coerceInputLiteral: (node: ValueNode, type: GraphQLInputType) => unknown
      valueToLiteral: (
        value: unknown,
        type: GraphQLInputType
      ) => ConstValueNode | undefined
    }
  | {
      valueFromAST: (
        node: ValueNode,
        type: GraphQLInputType,
        variables?: Variables
      ) => unknown
    }

// GraphQL 17 substitutes variables before invoking the scalar. Only v16
// passes a separate variables map and requires the old configuration keys.
function literalAPI(api: LiteralAPI) {
  if ('coerceInputLiteral' in api) {
    // Delegate ordinary values to GraphQL's own scalar literal conversion.
    const plain = new GraphQLScalarType({ name: 'Literal' })
    return {
      read: api.coerceInputLiteral,
      write: (value: unknown) => api.valueToLiteral(value, plain)
    }
  }
  return { read: api.valueFromAST }
}

const { read: readInputLiteral, write } = literalAPI(graphql)
export { readInputLiteral }

// v16 exposes coerced variables to Json, e.g. a decoded ID or Date. Retain
// that value for the lifetime of the substituted AST node on v17 as well.
const embedded = new WeakMap<ValueNode, unknown>()

export function embeddedValue(node: ValueNode) {
  return embedded.get(node)
}

// Some inputs (notably global IDs) do not use their output serialization
// for defaults. Keep those conversions local to the owning scalar.
const defaultEncoders = new WeakMap<
  GraphQLScalarType,
  (value: any) => unknown
>()

export function createScalar<Input, Output>(
  options: ScalarConfig<Input, Output>,
  encodeDefault?: (value: Input) => unknown
) {
  const config = write
    ? {
        ...options,
        valueToLiteral(value: unknown): ConstValueNode {
          // JSON keys such as "a-b" cannot be expressed as GraphQL names.
          const literal = write(value) ?? {
            kind: graphql.Kind.STRING,
            value: JSON.stringify(value)
          }
          embedded.set(literal, options.coerceInputValue(value))
          return literal
        }
      }
    : {
        name: options.name,
        description: options.description,
        serialize: options.coerceOutputValue,
        parseValue: options.coerceInputValue,
        parseLiteral: options.coerceInputLiteral
      }
  const scalar = new GraphQLScalarType<Input, Output>(config)
  if (encodeDefault) defaultEncoders.set(scalar, encodeDefault)
  return scalar
}

// v16 defaults are already internal values. v17 validates and coerces them
// as external inputs, including defaults nested inside objects and lists.
export function externalDefault(
  type: GraphQLInputType,
  value: unknown
): unknown {
  if (value == null) return value
  if (graphql.isNonNullType(type)) return externalDefault(type.ofType, value)
  if (graphql.isListType(type)) {
    return Array.isArray(value)
      ? value.map((item) => externalDefault(type.ofType, item))
      : value
  }
  if (graphql.isInputObjectType(type) && typeof value === 'object') {
    const fields = type.getFields()
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        fields[key] ? externalDefault(fields[key].type, item) : item
      ])
    )
  }
  if (graphql.isScalarType(type)) {
    const encode = defaultEncoders.get(type)
    if (encode) return encode(value)
  }
  if (
    graphql.isLeafType(type) &&
    'coerceOutputValue' in type &&
    typeof type.coerceOutputValue === 'function'
  ) {
    return type.coerceOutputValue(value)
  }
  return value
}

export function setInputDefault(
  config: GraphQLInputFieldConfig,
  value: unknown
) {
  if (value === undefined || typeof value === 'function') return
  const option = write
    ? { default: { value: externalDefault(config.type, value) } }
    : { defaultValue: value }
  Object.assign(config, option)
}
