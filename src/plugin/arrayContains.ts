import { literal } from 'sequelize'
import { SGModelCtrl } from '../types'

// Values always travel as bind parameters, including quotes and JSON null.
// Both the page query and its count must use the same bind list.
export default function arrayContains(
  model: SGModelCtrl,
  key: string,
  value: unknown,
  bind: unknown[]
) {
  const db = model.sequelize!
  const query = db.getQueryInterface()
  const field = model.getAttributes()[key]?.field || key
  const column =
    query.quoteIdentifier(model.name) + '.' + query.quoteIdentifier(field)
  const parameter = '$' + (bind.length + 1)
  const dialect = db.getDialect()
  if (dialect === 'mysql' || dialect === 'mariadb') {
    bind.push(JSON.stringify(value))
    return literal(`JSON_CONTAINS(${column}, ${parameter})`)
  }

  bind.push(JSON.stringify([value]))
  switch (dialect) {
    case 'sqlite':
      return literal(`EXISTS (SELECT 1 FROM json_each(${column}) AS elem
        JOIN json_each(${parameter}) AS wanted
        ON elem.type = wanted.type AND elem.value IS wanted.value)`)
    case 'postgres':
      return literal(`CAST(${column} AS jsonb) @> CAST(${parameter} AS jsonb)`)
    case 'mssql':
      return literal(`EXISTS (SELECT 1 FROM OPENJSON(${column}) AS elem
        JOIN OPENJSON(${parameter}) AS wanted ON elem.type = wanted.type
        AND (elem.value = wanted.value OR elem.type = 0))`)
    default:
      throw new Error(`Array contains is not supported for ${dialect}`)
  }
}
