import { versionInfo } from 'graphql'
import { toGlobalId } from 'graphql-relay'
import { SGSchema, SGInputFieldConfigMap } from '../../src'
import SGExecutor from '../SGExecutor'

const instant = '2026-02-03T04:05:06.789Z'

async function echo(input: SGInputFieldConfigMap) {
  return SGExecutor.new(
    {
      schemas: [new SGSchema('Account').fields({ name: { type: 'String' } })],
      dataTypes: [
        {
          name: 'Choice',
          definition: {
            discriminator: 'variant',
            mapping: {
              text: { type: 'String' },
              account: { type: 'Account' },
              date: { type: 'Date' }
            }
          }
        }
      ],
      queries: {
        echo: { input, output: { type: 'JSON' }, resolve: async (args) => args }
      }
    },
    {}
  )
}

describe('GraphQL 标量兼容性', () => {
  let executor: SGExecutor
  beforeAll(async () => {
    executor = await echo({
      date: { type: 'Date' },
      account: { type: 'AccountId' },
      json: { type: 'JSON' },
      choice: { type: 'Choice' }
    })
  })
  afterAll(async () => {
    await executor.sgContext.sequelize.close()
  })

  test('当前版本的标量接口均已注册', () => {
    for (const name of ['Date', 'AccountId', 'Json', 'ChoiceInput']) {
      const scalar = executor.graphQLSchema.getType(name)
      expect(scalar).toBeDefined()
      if (versionInfo.major >= 17) {
        expect(scalar).toMatchObject({
          coerceOutputValue: expect.any(Function),
          coerceInputValue: expect.any(Function),
          coerceInputLiteral: expect.any(Function)
        })
      }
    }
  })

  test('字面量与变量解出相同日期、数字 ID、JSON 和联合字段', async () => {
    const id = toGlobalId('Account', '17')
    const query = `query ($date:Date,$account:AccountId,$json:Json,$choice:ChoiceInput,$text:String) {
      literal:echo(date:"${instant}",account:"${id}",json:{nested:[$text,null]},choice:{variant:"account",value:"${id}"})
      variables:echo(date:$date,account:$account,json:$json,choice:$choice)
    }`
    const result = await executor.exec(query, {
      date: instant,
      account: id,
      json: { nested: ['text', null] },
      choice: { variant: 'account', value: id },
      text: 'text'
    })
    expect(result.errors).toBeUndefined()
    const expected = {
      date: new Date(instant),
      account: 17,
      json: { nested: ['text', null] },
      choice: { variant: 'account', value: 17 }
    }
    expect(result.data?.literal).toEqual(expected)
    expect(result.data?.variables).toEqual(expected)
  })

  test('字符串 ID 与联合类型中的嵌套变量', async () => {
    const { data, errors } = await executor.exec(
      `query ($id:AccountId,$text:String) {
      echo(account:$id, choice:{variant:"text",value:$text})
    }`,
      { id: toGlobalId('Account', 'a-001'), text: '内容' }
    )
    expect(errors).toBeUndefined()
    expect(data?.echo).toEqual({
      account: 'a-001',
      choice: { variant: 'text', value: '内容' }
    })
  })

  test('JSON 内嵌变量保留非 GraphQL 键名、解码后的 ID 和日期', async () => {
    const json = { 'a-b': 1, nested: [{ 汉字: true }, null] }
    const { data, errors } = await executor.exec(
      'query($j:Json,$id:AccountId,$d:Date){echo(json:{obj:$j,id:$id,date:$d})}',
      { j: json, id: toGlobalId('Account', 12), d: instant }
    )
    expect(errors).toBeUndefined()
    expect(data?.echo.json).toEqual({
      obj: json,
      id: 12,
      date: new Date(instant)
    })
  })

  test.each([
    'date:1',
    'date:"not-a-date"',
    'account:1',
    `account:"${toGlobalId('Other', 1)}"`,
    'choice:{value:1}',
    'choice:{variant:"missing",value:"x"}',
    'choice:{variant:"text",value:1}'
  ])('拒绝非法字面量 %s', async (input) => {
    const result = await executor.exec(`{echo(${input})}`)
    expect(result.errors?.length).toBeGreaterThan(0)
    expect(result.data).toBeUndefined()
  })
})

test('原有输入默认值保留 false、0、空字符串、null 和嵌套 Date', async () => {
  const field = (type: string, defaultValue: unknown) => ({
    type,
    metadata: { graphql: { defaultValue } }
  })
  const executor = await echo({
    enabled: field('Boolean', false),
    num: field('Integer', 0),
    str: field('String', ''),
    empty: field('String', null),
    date: field('Date', new Date(instant)),
    skipped: field('String', () => 'skip'),
    absent: { type: 'String' },
    options: {
      properties: { dates: { elements: { type: 'Date' } } },
      metadata: { graphql: { defaultValue: { dates: [new Date(instant)] } } }
    }
  })
  try {
    const { data, errors } = await executor.exec('{echo}')
    expect(errors).toBeUndefined()
    expect(data?.echo).toEqual({
      enabled: false,
      num: 0,
      str: '',
      empty: null,
      date: new Date(instant),
      options: { dates: [new Date(instant)] }
    })
    expect(data?.echo).not.toHaveProperty('absent')
    expect(data?.echo).not.toHaveProperty('skipped')
    const provided = await executor.exec('{echo(enabled:true,num:2,date:null)}')
    expect(provided.errors).toBeUndefined()
    expect(provided.data?.echo).toMatchObject({
      enabled: true,
      num: 2,
      date: null
    })
  } finally {
    await executor.sgContext.sequelize.close()
  }
})

test('全局 ID 默认值仍向 resolver 提供内部主键', async () => {
  const executor = await echo({
    id: { type: 'AccountId', metadata: { graphql: { defaultValue: 7 } } },
    choice: {
      type: 'Choice',
      metadata: { graphql: { defaultValue: { variant: 'account', value: 9 } } }
    },
    other: {
      type: 'AccountId',
      metadata: { graphql: { defaultValue: 'external-key' } }
    }
  })
  try {
    const { data, errors } = await executor.exec('{echo}')
    expect(errors).toBeUndefined()
    expect(data?.echo).toEqual({
      id: 7,
      other: 'external-key',
      choice: { variant: 'account', value: 9 }
    })
  } finally {
    await executor.sgContext.sequelize.close()
  }
})
