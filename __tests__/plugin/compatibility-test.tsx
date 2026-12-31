import { SGSchema } from '../../src'
import SGExecutor from '../SGExecutor'
import { queryFixture } from '../queryFixture'

test('JSON 字面量保留 null、枚举、嵌套列表与变量', async () => {
  const { query, db } = await queryFixture(
    {},
    {
      queries: {
        echo: {
          input: { json: { type: 'JSON' } },
          output: { type: 'JSON' },
          resolve: async (args) => args.json
        }
      }
    }
  )
  try {
    const data = {
      n: null,
      str: 'x',
      list: [null, { nested: 'y' }, 0, false, 'ACTIVE']
    }
    const result = await query(
      `query($data:Json,$value:String) {
      literal:echo(json:{n:null,str:"x",list:[null,{nested:$value},0,false,ACTIVE]})
      variable:echo(json:$data)
    }`,
      { data, value: 'y' }
    )
    expect(result.literal).toEqual(data)
    expect(result.variable).toEqual(data)
  } finally {
    await db.close()
  }
})

test('函数式默认插件配置同时作用于 schema 和 model，局部配置优先', async () => {
  const calls: string[] = []
  const executor = await SGExecutor.new(
    {
      schemas: [
        new SGSchema('Configured', { plugin: { cache: { enable: false } } }),
        new SGSchema('Disabled'),
        new SGSchema('Default')
      ],
      plugins: [
        {
          name: 'cache',
          defaultOptions: (schema) => ({ enable: schema.name !== 'Disabled' }),
          applyToSchema: (schema) => {
            calls.push('schema/' + schema.name)
          },
          applyToModel: (model) => {
            calls.push('model/' + model.name)
          }
        }
      ]
    },
    {}
  )
  try {
    expect(calls).toEqual(['schema/Default', 'model/Default'])
  } finally {
    await executor.sgContext.sequelize.close()
  }
})

test('单条查询增加唯一字段，默认仍保留原有参数', async () => {
  const { query, db } = await queryFixture()
  try {
    expect(
      await query('{a:item(code:"c2"){name} b:item(other:"v",num:1){name}}')
    ).toEqual({ a: { name: 'C' }, b: { name: 'A' } })
  } finally {
    await db.close()
  }
})

test('单条查询可显式遵循 searchable 设置', async () => {
  const { executor, db } = await queryFixture({
    singularQuery: { enable: true, respectSearchable: true }
  })
  try {
    const args = executor.graphQLSchema
      .getQueryType()!
      .getFields()
      .item.args.map((a) => a.name)
    expect(args).not.toContain('other')
    expect(args).toContain('code')
  } finally {
    await db.close()
  }
})

test('mutation 的 relay 字段可重查数据，自定义同名字段优先', async () => {
  const { query, db } = await queryFixture(
    {},
    {
      mutations: {
        custom: {
          input: {},
          output: { relay: { type: 'String' } },
          mutateAndGetPayload: async () => ({ relay: 'custom' })
        }
      }
    }
  )
  try {
    const data = await query(`mutation{
      addItem(input:{name:"Added",num:6,clientMutationId:"id"}){relay{item(num:6){name}}}
      custom(input:{clientMutationId:"custom"}){relay}
    }`)
    expect(data.addItem.relay.item.name).toBe('Added')
    expect(data.custom.relay).toBe('custom')
  } finally {
    await db.close()
  }
})
