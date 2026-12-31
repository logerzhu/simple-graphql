import { Op } from 'sequelize'
import { LruCacheManager } from '../../src'
import { snapshot } from '../../src/plugin/cache/instanceToData'
import { queryFixture, selection } from '../queryFixture'

describe('查询缓存和批量加载', () => {
  let fixture: Awaited<ReturnType<typeof queryFixture>>
  beforeEach(async () => {
    fixture = await queryFixture()
  })
  afterEach(async () => {
    await fixture.db.close()
  })

  test('关联筛选、符号运算符和 required 参与缓存键', async () => {
    const { Item, Detail } = fixture
    const options = (op: symbol, required = true) => ({
      include: [
        {
          model: Detail,
          as: 'details',
          required,
          where: { note: { [op]: 'a' } }
        }
      ]
    })
    const cache = Item.withCache()
    expect((await cache.findAll(options(Op.eq))).map((r) => r.id)).toEqual([1])
    expect((await cache.findAll(options(Op.ne))).map((r) => r.id)).toEqual([2])
    expect(await cache.count(options(Op.eq))).toBe(1)
    expect(await cache.count(options(Op.eq, false))).toBe(5)
    const context = {}
    const rows = await Promise.all(
      [Op.eq, Op.ne].map((op) =>
        Item.findOneForGraphQL(options(op), context, selection())
      )
    )
    expect(rows.map((row) => row?.id)).toEqual([1, 2])
    await Detail.update({ note: 'c' }, { where: { id: 1 } })
    expect(await cache.count(options(Op.eq))).toBe(0)
  })

  test('批量主键查询合并原条件，找不到时返回 null', async () => {
    const { Item } = fixture
    const context = {}
    const info = selection()
    const find = jest.spyOn(Item, 'findAll')
    const read = (id: number, name: string) =>
      Item.findByPkForGraphQL(id, { where: { name } }, context, info)
    const rows = await Promise.all([read(1, 'A'), read(2, 'A'), read(1, 'B')])
    expect(rows[0]?.id).toBe(1)
    expect(rows.slice(1)).toEqual([null, null])
    expect(find).toHaveBeenCalledTimes(2)
    expect(
      await Item.findByPkForGraphQL(1, { where: { id: 2 } }, context, info)
    ).toBeNull()
    expect(await Item.findByPkForGraphQL(999, {}, context, info)).toBeNull()
  })

  test('显式事务与 CLS 事务绕过缓存，回滚后仍能读到原值', async () => {
    const { Item, db } = fixture
    const cache = Item.withCache()
    const where = { id: 1 }
    const context = {}
    const read = () => Item.findByPkForGraphQL(1, {}, context, selection())
    await read()
    await cache.findOne({ where })
    await expect(
      db.transaction(async (transaction) => {
        await Item.update({ name: 'temporary' }, { where, transaction })
        expect((await cache.findOne({ where }))?.get('name')).toBe('temporary')
        expect(
          (await cache.findAll({ where, transaction }))[0].get('name')
        ).toBe('temporary')
        expect(await cache.count({ where, transaction })).toBe(1)
        expect((await read())?.get('name')).toBe('temporary')
        expect(
          (
            await Item.findOneForGraphQL(
              { where, transaction },
              context,
              selection()
            )
          )?.get('name')
        ).toBe('temporary')
        throw new Error('rollback test')
      })
    ).rejects.toThrow('rollback test')
    expect((await read())?.get('name')).toBe('A')
    expect((await cache.findOne({ where }))?.get('name')).toBe('A')
    await db.transaction(async (transaction) => {
      await Item.update({ name: 'committed' }, { where, transaction })
    })
    expect((await cache.findOne({ where }))?.get('name')).toBe('committed')
  })

  test('首次与命中缓存的实例都不能改写缓存快照', async () => {
    const { Item } = fixture
    const read = () => Item.withCache().findOne({ where: { id: 1 } })
    const find = jest.spyOn(Item, 'findOne')
    for (let i = 0; i < 3; i++) {
      const row = (await read())!
      expect(row.get('name')).toBe('A')
      expect(row.get('tags')).toEqual(["O'Reilly", 'one'])
      expect(row.get('date')).toEqual(new Date('2026-01-01'))
      row.set('name', 'unsaved')
      ;(row.get('tags') as string[]).push('not persisted')
    }
    expect(find).toHaveBeenCalledTimes(1)
  })

  test('同一请求更新后两个加载方法都能读到最新数据', async () => {
    const { Item } = fixture
    const context = {}
    const read = () =>
      Promise.all([
        Item.findByPkForGraphQL(1, {}, context, selection()),
        Item.findOneForGraphQL({ where: { id: 1 } }, context, selection())
      ]).then((rows) => rows.map((row) => row?.get('name')))
    expect(await read()).toEqual(['A', 'A'])
    await Item.update({ name: 'new' }, { where: { id: 1 } })
    expect(await read()).toEqual(['new', 'new'])
  })
})

test('按完整缓存键删除，保留相似模型和其他前缀', async () => {
  const cache = new LruCacheManager()
  for (const key of [
    'SG.v1|count|Item|x',
    'SG.v1|find|Detail|Item|y',
    'SG.v1|count|Items|x',
    'SGXv1|count|Item|x',
    'other|count|Item|x'
  ]) {
    await cache.set(key, 1)
  }
  expect(await cache.del('SG.v1|*|Item|*')).toBe(2)
  expect(await cache.get('SG.v1|count|Items|x')).toBe(1)
  expect(await cache.get('SGXv1|count|Item|x')).toBe(1)
  expect(await cache.del('other|count|It[e-f]m|?')).toBe(1)
})

test('LRU 过期时间按秒计算，覆盖值重置原过期时间', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1000)
  try {
    const cache = new LruCacheManager()
    await cache.set('a', 1, 2)
    await cache.set('b', 2, 1)
    await cache.set('b', 3)
    now.mockReturnValue(2999)
    expect(await cache.get('a')).toBe(1)
    now.mockReturnValue(3000)
    expect(await cache.get('a')).toBeUndefined()
    expect(await cache.get('b')).toBe(3)
  } finally {
    now.mockRestore()
  }
})

test('LRU 读取与覆盖更新最近使用顺序，并按容量淘汰', async () => {
  const cache = new LruCacheManager(2)
  await cache.set('a', 1)
  await cache.set('b', 2)
  expect(await cache.get('a')).toBe(1)
  await cache.set('c', 3)
  expect(await cache.get('b')).toBeUndefined()
  await cache.set('a', 4)
  await cache.set('d', 5)
  expect(await cache.get('c')).toBeUndefined()
  expect([...cache.cacheMap]).toEqual([
    ['a', 4],
    ['d', 5]
  ])
  expect(cache.cacheMap.size).toBe(2)
  const empty = new LruCacheManager(0)
  await empty.set('a', 1)
  expect(empty.cacheMap.size).toBe(0)
})

test('缓存快照独立复制嵌套内容、日期、Buffer 和符号键，保留循环引用', () => {
  const key = Symbol('key')
  const entry = { value: 'original' }
  const source = {
    nested: [entry],
    date: new Date('2026-01-01'),
    bytes: Buffer.from([1, 2]),
    [key]: entry,
    map: new Map([['entry', entry]]),
    set: new Set([entry]),
    self: undefined as unknown
  }
  source.self = source
  const copy = snapshot(source)
  expect(copy.self).toBe(copy)
  expect(copy[key]).toBe(copy.nested[0])
  expect(copy.map.get('entry')).toBe(copy[key])
  expect(copy.set.has(copy[key])).toBe(true)
  expect(Buffer.isBuffer(copy.bytes)).toBe(true)
  copy.nested[0].value = 'changed'
  copy.date.setUTCFullYear(2027)
  copy.bytes[0] = 9
  expect(source.nested[0].value).toBe('original')
  expect(source.date.getUTCFullYear()).toBe(2026)
  expect(source.bytes[0]).toBe(1)
})
