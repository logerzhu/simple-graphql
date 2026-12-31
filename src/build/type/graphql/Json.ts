import { createScalar, embeddedValue } from '../../graphqlCompat'
import { Kind, ValueNode, valueFromASTUntyped } from 'graphql'

function coerceInputLiteral(
  ast: ValueNode,
  variables?: Record<string, unknown> | null
): any {
  const embedded = embeddedValue(ast)
  if (embedded !== undefined) return embedded
  if (ast.kind === Kind.OBJECT) {
    // Define own data properties, even for keys like __proto__.
    return Object.fromEntries(
      ast.fields.map((field) => [
        field.name.value,
        coerceInputLiteral(field.value, variables)
      ])
    )
  }
  if (ast.kind === Kind.LIST) {
    return ast.values.map((value) => coerceInputLiteral(value, variables))
  }
  return valueFromASTUntyped(ast, variables)
}

export default createScalar<any, unknown>({
  name: 'Json',
  coerceOutputValue(value) {
    return value
  },
  coerceInputValue(value) {
    return value
  },
  coerceInputLiteral
})
