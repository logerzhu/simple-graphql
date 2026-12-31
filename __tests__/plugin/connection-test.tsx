import { queryFixture } from '../queryFixture'

let fixture: Awaited<ReturnType<typeof queryFixture>>
beforeAll(async () => {
  fixture = await queryFixture()
})
afterAll(async () => {
  await fixture.db.close()
})

test.each([
  ['first:2', ['A', 'B'], ['1', '2']],
  ['last:2', ['D', 'E'], ['4', '5']],
  ['last:2, before:"4"', ['B', 'C'], ['2', '3']],
  ['last:0', [], []],
  ['first:0', [], []],
  ['first:2, after:"5"', [], []],
  ['first:2, after:"1", before:"3"', ['B'], ['2']],
  ['first:3, last:2, after:"1"', ['C', 'D'], ['3', '4']],
  ['last:2, sort:[{field:num,order:DESC}]', ['B', 'A'], ['4', '5']],
  ['first:2, sort:[{field:num}]', ['A', 'B'], ['1', '2']]
])('分页 %s', async (args, names, cursors) => {
  const { items } = await fixture.query(
    `{items(${args}){count edges{node{name} cursor}}}`
  )
  expect(items.count).toBe(5)
  expect(items.edges.map((edge) => edge.node.name)).toEqual(names)
  expect(items.edges.map((edge) => edge.cursor)).toEqual(cursors)
})

test.each([
  'first:5',
  'last:2',
  'first:2,after:"2"',
  'last:2,before:"4"',
  'last:0'
])('只选 pageInfo 时保持一致 %s', async (args) => {
  const fields = 'pageInfo{startCursor endCursor hasPreviousPage hasNextPage}'
  const { page, full } = await fixture.query(
    `{page:items(${args}){${fields}} full:items(${args}){${fields} edges{cursor}}}`
  )
  expect(page.pageInfo).toEqual(full.pageInfo)
  if (args === 'first:5')
    expect(page.pageInfo).toEqual({
      startCursor: '1',
      endCursor: '5',
      hasPreviousPage: false,
      hasNextPage: false
    })
})

test('不传 selectionInfo 时返回实际分页、总数和字段', async () => {
  const page = await fixture.Item.resolveRelayConnection({
    pagination: { last: 2 }
  })
  expect(page.count).toBe(5)
  expect(page.edges.map((e) => e.node.get('name'))).toEqual(['D', 'E'])
})

test('具名片段与无类型条件的内联片段支持嵌套和别名', async () => {
  const { items } = await fixture.query(
    `query($enabled:Boolean!){
    items(first:1){ ... @include(if:$enabled) { edges { node { ...F ... @skip(if:false) { number:num } } } } }
  } fragment F on Item { ... @include(if:true){name} }`,
    { enabled: true }
  )
  expect(items.edges).toEqual([{ node: { name: 'A', number: 1 } }])
})

test.each([
  ['first:-1', 'non-negative integers'],
  ['last:1.5', 'non-negative integers'],
  ['after:"2x"', 'Invalid after'],
  ['before:"-1"', 'Invalid before'],
  ['condition:[null]', 'condition'],
  ['sort:[null]', 'sort.field'],
  ['sort:[{order:DESC}]', 'sort.field']
])('无效查询参数 %s 给出可读错误', async (args, message) => {
  const { errors } = await fixture.executor.exec(
    `{items(${args}){edges{cursor}}}`
  )
  expect(errors?.[0].message).toContain(message)
})

test('数组 contains 使用绑定值，支持映射列名、引号和计数', async () => {
  const { items } = await fixture.query(
    `query($tag:String){
    items(condition:[{tags:{contains:$tag}},{tags:{contains:"absent"}}]){count edges{node{name}}}
  }`,
    { tag: "O'Reilly" }
  )
  expect(items).toEqual({ count: 1, edges: [{ node: { name: 'A' } }] })
})

test('保留旧单值变量与 gte/lte，支持新增数字和日期区间', async () => {
  const result = await fixture.query(
    `query($n:Int,$values:[Int]){
    legacy: items(condition:[{num:{between:$n}}]){count}
    legacyNot: items(condition:[{num:{notBetween:$n}}]){count}
    bounds: items(condition:[{num:{gte:2,lte:4}}]){count}
    match: items(condition:[{num:{betweenRange:$values}}]){count edges{node{name}}}
    outside: items(condition:[{price:{notBetweenRange:[1.5,3.5]}}]){count}
    dates: items(condition:[{date:{betweenRange:["2026-01-02","2026-01-04"]}}]){count}
  }`,
    { n: 2, values: [2, 4] }
  )
  expect(result.legacy.count).toBe(1)
  expect(result.legacyNot.count).toBe(4)
  expect(result.bounds.count).toBe(3)
  expect(result.match.count).toBe(3)
  expect(result.match.edges.map((edge) => edge.node.name)).toEqual([
    'B',
    'C',
    'D'
  ])
  expect(result.outside.count).toBe(2)
  expect(result.dates.count).toBe(3)
})

test.each(['[]', '[2]', '[1,2,3]', '[1,null]'])(
  '错误区间 %s 不应忽略过滤条件',
  async (values) => {
    const result = await fixture.executor.exec(
      `{items(condition:[{num:{betweenRange:${values}}}]){count}}`
    )
    expect(result.errors?.[0].message).toContain('two non-null endpoints')
  }
)

test('betweenAsList 开启后原字段也接受两个端点', async () => {
  const { query, db } = await queryFixture({
    pluralQuery: { enable: true, betweenAsList: true }
  })
  try {
    const result = await query(
      `query($values:[Int]){
      match: items(condition:[{num:{between:[2,4]}}]){count}
      outside: items(condition:[{num:{notBetween:$values}}]){count}
      alias: items(condition:[{num:{betweenRange:$values}}]){count}
    }`,
      { values: [2, 4] }
    )
    expect(result).toEqual({
      match: { count: 3 },
      outside: { count: 2 },
      alias: { count: 3 }
    })
  } finally {
    await db.close()
  }
})
