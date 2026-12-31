import { col, fn, where } from 'sequelize'
import {
  LruCacheManager,
  SGSchema,
  SGCacheManager,
  SGPluginConfig
} from '../../src'
import SGExecutor from '../SGExecutor'
import { queryFixture, selection } from '../queryFixture'

test.each([
  ['root', 'child'],
  ['v[1]', 'v[1]'],
  ['root', 'root']
])('子表写入后重新加载父表关联，缓存前缀 %s / %s', async (parent, child) => {
  const item = new SGSchema('Item', {
    plugin: {
      cache: { enable: true, prefix: parent },
      singularQuery: { enable: true }
    }
  })
    .fields({ name: { type: 'String' } })
    .hasMany({
      lines: { target: 'Line', foreignField: 'item', outputStructure: 'Array' }
    })
  const line = new SGSchema('Line', {
    plugin: { cache: { enable: true, prefix: child } }
  }).fields({ item: { type: 'Item' }, text: { type: 'String' } })
  const executor = await SGExecutor.new({ schemas: [item, line] }, {})
  const { Item, Line } = executor.sgContext.models
  const read = async () => {
    const result = await executor.exec('{item(name:"A"){lines{text}}}')
    expect(result.errors).toBeUndefined()
    return result.data?.item?.lines[0].text
  }
  try {
    await Item.create({ name: 'A' })
    await Line.create({ itemId: 1, text: 'before' })
    expect(await read()).toBe('before')
    await Line.update({ text: 'after' }, { where: { id: 1 } })
    expect(await read()).toBe('after')
  } finally {
    await executor.sgContext.sequelize.close()
  }
})

test.each(['v[1]', 'p*', 'v?', 'v%5B1%5D', 'a|b'])(
  '前缀 %s 作为字面量，不能误删其他前缀',
  async (prefix) => {
    const cacheManager = new LruCacheManager()
    const { Item, db } = await queryFixture({
      cache: { enable: true, prefix, cacheManager }
    })
    try {
      for (const other of ['v1', 'prod', 'SG'])
        await cacheManager.set(other + '|count|Item|x', 1)
      const read = async () =>
        (await Item.withCache().findOne({ where: { id: 1 } }))?.get('name')
      expect(await read()).toBe('A')
      await Item.update({ name: 'changed' }, { where: { id: 1 } })
      expect(await read()).toBe('changed')
      for (const other of ['v1', 'prod', 'SG'])
        expect(await cacheManager.get(other + '|count|Item|x')).toBe(1)
    } finally {
      await db.close()
    }
  }
)

test('自定义缓存键不能让不支持复用的表达式查询共用结果', async () => {
  class Versioned extends LruCacheManager {
    buildCacheKey(...args: Parameters<SGCacheManager['buildCacheKey']>) {
      return 'v1|' + super.buildCacheKey(...args)
    }
  }
  const manager = new Versioned()
  const { Item, query, db } = await queryFixture({
    cache: { enable: true, cacheManager: manager }
  })
  try {
    const read = async (name: string) =>
      (
        await Item.withCache().findAll({
          where: where(fn('lower', col('name')), name)
        })
      ).map((row) => row.get('name'))
    expect(await read('a')).toEqual(['A'])
    expect(await read('b')).toEqual(['B'])
    expect(
      await query(
        '{items(condition:[{tags:{contains:"one"}}]){count edges{node{name}}}}'
      )
    ).toEqual({ items: { count: 1, edges: [{ node: { name: 'A' } }] } })
    expect(manager.cacheMap.size).toBe(0)
    await Item.withCache().count()
    expect(manager.cacheMap.size).toBeGreaterThan(0)
  } finally {
    await db.close()
  }
})

test('关闭共享缓存时只复用同一请求内的读结果，提交后立即刷新', async () => {
  const { Item, db } = await queryFixture({ cache: { enable: false } })
  try {
    const context = {}
    const info = selection()
    const findAll = jest.spyOn(Item, 'findAll')
    const findOne = jest.spyOn(Item, 'findOne')
    const pk = async (ctx: object) =>
      (await Item.findByPkForGraphQL(1, {}, ctx, info))?.get('name')
    const one = async (ctx: object) =>
      (await Item.findOneForGraphQL({ where: { id: 1 } }, ctx, info))?.get(
        'name'
      )
    for (let i = 0; i < 3; i++) expect(await pk(context)).toBe('A')
    expect(findAll).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 3; i++) expect(await one(context)).toBe('A')
    expect(findOne).toHaveBeenCalledTimes(1)
    await one({})
    expect(findOne).toHaveBeenCalledTimes(2)
    await Item.update({ name: 'after' }, { where: { id: 1 } })
    expect(await pk(context)).toBe('after')
    expect(await one(context)).toBe('after')
    await db.transaction(async (transaction) => {
      await Item.update(
        { name: 'committed' },
        { where: { id: 1 }, transaction }
      )
      expect(await one(context)).toBe('committed')
    })
    expect(await pk(context)).toBe('committed')
    expect(await one(context)).toBe('committed')
  } finally {
    await db.close()
  }
})

test('同一插件的默认配置按构建和模型隔离，两个阶段共用一次计算结果', async () => {
  const defaults = jest.fn(() => ({ enable: true }))
  const instances: object[] = []
  const plugin: SGPluginConfig = {
    name: 'probe',
    defaultOptions: defaults,
    applyToSchema: (_, options) => {
      instances.push(options)
    },
    applyToModel: (_, options) => {
      instances.push(options)
    }
  }
  for (let i = 0; i < 2; i++) {
    const executor = await SGExecutor.new(
      { schemas: [new SGSchema('Item')], plugins: [plugin] },
      {}
    )
    await executor.sgContext.sequelize.close()
  }
  expect(defaults).toHaveBeenCalledTimes(2)
  expect(instances[0]).toBe(instances[1])
  expect(instances[2]).toBe(instances[3])
  expect(instances[0]).not.toBe(instances[2])
})

test('JSON 字面量、嵌套对象和变量均保留普通对象语义', async () => {
  const { query, db } = await queryFixture(
    {},
    {
      queries: {
        check: {
          input: { data: { type: 'JSON' } },
          output: { type: 'Boolean' },
          resolve: async ({ data }) =>
            data.hasOwnProperty('key') &&
            data.key[0].hasOwnProperty('n') &&
            data.key[0].n === null &&
            Object.getPrototypeOf(data) === Object.prototype
        }
      }
    }
  )
  try {
    const result = await query(
      'query($data:Json){literal:check(data:{key:[{n:null}]}) variable:check(data:$data)}',
      { data: { key: [{ n: null }] } }
    )
    expect(result).toEqual({ literal: true, variable: true })
  } finally {
    await db.close()
  }
})

test('省略 first 默认 100 条，显式 null 则保留所有剩余记录', async () => {
  const { Item, db, query } = await queryFixture()
  try {
    await Item.bulkCreate(
      Array.from({ length: 100 }, (_, i) => ({ num: i + 6 }))
    )
    const read = (variables: { n?: number | null }) =>
      query(
        'query($n:Float){items(first:$n){edges{cursor} pageInfo{endCursor hasNextPage}}}',
        variables
      )
    expect((await read({})).items.edges).toHaveLength(100)
    const { items } = await read({ n: null })
    expect(items.edges).toHaveLength(105)
    const lastPage = await query('{items(before:""){edges{cursor}}}')
    expect(lastPage.items.edges).toHaveLength(100)
    expect(lastPage.items.edges[0].cursor).toBe('6')
    const next = await query('{items(after:"2.0",first:1){edges{cursor}}}')
    expect(next.items.edges[0].cursor).toBe('3')
    expect(items.pageInfo).toEqual({ endCursor: '105', hasNextPage: false })
    expect(
      (await query('{items(first:null,after:"2"){edges{cursor}}}')).items.edges
    ).toHaveLength(103)
    expect((await read({ n: 0 })).items.edges).toHaveLength(0)
  } finally {
    await db.close()
  }
})

test.each(['$5', '$user', '$$', 'v$1'])(
  '文本 %s 能单独筛选，也能和 contains 同时使用',
  async (text) => {
    const { Item, query, db } = await queryFixture()
    try {
      await Item.update({ name: text }, { where: { id: 1 } })
      const count = await query(
        'query($s:String){items(condition:[{name:{eq:$s}}]){count}}',
        { s: text }
      )
      expect(count.items.count).toBe(1)
      const mixed = await query(
        'query($s:String){items(condition:[{name:{eq:$s},tags:{contains:"one"}}]){count edges{node{name}}}}',
        { s: text }
      )
      expect(mixed.items).toEqual({
        count: 1,
        edges: [{ node: { name: text } }]
      })
    } finally {
      await db.close()
    }
  }
)

test('LRU 具体类继续兼容数字键和 null 过期参数', async () => {
  const cache = new LruCacheManager()
  await cache.set(123, 'x', 60)
  await cache.set('123', 'y', null)
  expect(await cache.get(123)).toBe('x')
  expect(await cache.get('123')).toBe('y')
})

test.each(['pk', 'one'])(
  '请求级复用不泄漏未保存的字段或数组修改 %s',
  async (mode) => {
    const { Item, db } = await queryFixture({ cache: { enable: false } })
    try {
      const context = {}
      const info = selection('{item{name tags date}}')
      const findAll = jest.spyOn(Item, 'findAll')
      const read = () =>
        mode === 'pk'
          ? Item.findByPkForGraphQL(1, {}, context, info)
          : Item.findOneForGraphQL({ where: { id: 1 } }, context, info)
      const a = (await read())!
      a.set('name', 'not saved')
      ;(a.get('tags') as string[]).push('not saved')
      const b = (await read())!
      expect(b.get('name')).toBe('A')
      expect(b.get('tags')).toEqual(["O'Reilly", 'one'])
      expect(b.get('date')).toEqual(new Date('2026-01-01'))
      expect(b.changed()).toBe(false)
      expect(findAll).toHaveBeenCalledTimes(1)
      await b.update({ name: 'saved' })
      expect((await read())?.get('name')).toBe('saved')
    } finally {
      await db.close()
    }
  }
)

test('请求级复用保留关联实例，子表写入后重新加载', async () => {
  const { Item, Detail, db } = await queryFixture({ cache: { enable: false } })
  try {
    const context = {}
    const info = selection('{item{name}}')
    const read = async () => {
      const row = await Item.findByPkForGraphQL(
        1,
        { include: [{ model: Detail, as: 'details' }] },
        context,
        info
      )
      return (row?.get('details') as InstanceType<typeof Detail>[])[0]
    }
    const a = await read()
    a.set('note', 'unsaved')
    expect((await read()).get('note')).toBe('a')
    await Detail.update({ note: 'changed' }, { where: { id: 1 } })
    expect((await read()).get('note')).toBe('changed')
  } finally {
    await db.close()
  }
})

test('美元符号与列表、模式和数组筛选可组合使用', async () => {
  const { Item, query, db } = await queryFixture()
  try {
    await Item.update({ name: '$5' }, { where: { id: 1 } })
    for (const predicate of [
      'in:["$5","A"]',
      'startsWith:"$"',
      'endsWith:"$5"',
      'substring:"$5"',
      'like:"$%"'
    ]) {
      const { items } = await query(
        `{items(condition:[{name:{${predicate}},tags:{contains:"one"}}]){count edges{node{name}}}}`
      )
      expect(items).toEqual({ count: 1, edges: [{ node: { name: '$5' } }] })
    }
  } finally {
    await db.close()
  }
})
