import { GraphQLResolveInfo, parse } from 'graphql'
import { SGPluginOptionsMap, SGSchema, SGBuildConfig } from '../src'
import SGExecutor from './SGExecutor'

export async function queryFixture(
  plugin: SGPluginOptionsMap = {},
  config: SGBuildConfig = {}
) {
  const item = new SGSchema('Item', {
    plugin: {
      singularQuery: { enable: true },
      pluralQuery: { enable: true },
      addMutation: { enable: true },
      updateMutation: { enable: true },
      ...plugin
    }
  })
    .fields({
      name: { type: 'String' },
      num: { type: 'Integer' },
      price: { type: 'Number' },
      date: { type: 'Date' },
      tags: {
        elements: { type: 'String' },
        metadata: { column: { field: 'labels' } }
      },
      code: { type: 'String', metadata: { column: { unique: true } } },
      other: { type: 'String', metadata: { graphql: { searchable: false } } }
    })
    .hasMany({ details: { target: 'Detail', foreignField: 'item' } })
  const detail = new SGSchema('Detail').fields({
    note: { type: 'String' },
    item: { type: 'Item' }
  })
  const executor = await SGExecutor.new(
    { schemas: [item, detail], ...config },
    {}
  )
  const { Item, Detail } = executor.sgContext.models
  await Item.bulkCreate(
    ['A', 'B', 'C', 'D', 'E'].map((name, i) => ({
      name,
      num: i + 1,
      code: 'c' + i,
      other: 'v',
      price: i + 0.5,
      date: new Date(Date.UTC(2026, 0, i + 1)),
      tags: i === 0 ? ["O'Reilly", 'one'] : ['other']
    }))
  )
  await Detail.bulkCreate([
    { note: 'a', itemId: 1 },
    { note: 'b', itemId: 2 }
  ])
  const query = async (source: string, variables = {}) => {
    const { data, errors } = await executor.exec(source, variables)
    expect(errors).toBeUndefined()
    return data!
  }
  return { executor, Item, Detail, query, db: executor.sgContext.sequelize }
}

export function selection(source = '{ item { name } }'): GraphQLResolveInfo {
  const operation = parse(source).definitions[0]
  if (operation.kind !== 'OperationDefinition')
    throw new Error('expected operation')
  return {
    fieldNodes: operation.selectionSet.selections,
    fragments: {}
  } as GraphQLResolveInfo
}
