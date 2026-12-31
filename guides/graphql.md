# GraphQL 操作指南

[回到首页](../README.md) · [模型与数据类型](models.md) · [扩展与运行维护](extensions.md)

下面沿用首页的 `models.cjs`。示例中的 `Task` 启用了单条查询、列表查询、新增、更新、删除和版本字段。

[一次跑通增删改查](#一次跑通增删改查) · [自动生成的操作](#自动生成的操作) · [条件、排序与分页](#条件排序与分页) · [查看真实 Schema](#查看真实-schema)

## 一次跑通增删改查

安装首页所列的 GraphQL 和 Relay 依赖。把代码保存为 `crud.cjs`，放在 `models.cjs` 同目录，运行 `node crud.cjs`。

```js
const { graphql } = require('graphql')
const { buildOperationSchema } = require('simple-graphql/graphql')
const { withTasks } = require('./models.cjs')

withTasks(async registry => {
  const schema = buildOperationSchema({ registry })

  async function run(source, variableValues) {
    const { data, errors } = await graphql({
      schema, source, variableValues, contextValue: {}
    })
    if (errors?.length) throw errors[0]
    return data
  }

  const added = await run(
    `mutation ($input: AddTaskInput!) {
      addTask(input: $input) {
        clientMutationId
        addedTaskEdge { node { id title version } }
      }
    }`,
    { input: { clientMutationId: 'add-1', title: '检查链接', priority: 3 } }
  )
  const { id, version } = added.addTask.addedTaskEdge.node

  const updated = await run(
    `mutation ($input: UpdateTaskInput!) {
      updateTask(input: $input) { changedTask { done version } }
    }`,
    { input: { clientMutationId: 'update-1', id, version, values: { done: true } } }
  )
  console.log('updated', updated.updateTask.changedTask.done)

  const current = await run(
    'query ($id: TaskId!) { task(id: $id) { title done } }',
    { id }
  )
  console.log('read', current.task.title)

  const removed = await run(
    `mutation ($input: DeleteTaskInput!) {
      deleteTask(input: $input) { deletedTask { title } }
    }`,
    { input: { clientMutationId: 'delete-1', id } }
  )
  console.log('deleted', removed.deleteTask.deletedTask.title)
}).catch(error => {
  console.error(error)
  process.exitCode = 1
})
```

运行后应看到以下输出。

```text
updated true
read 检查链接
deleted 检查链接
```

**ID 传递规则。** 返回的 `Task.id` 是 Relay 全局 ID。把它原样传给 `TaskId` 输入，或传给 `node(id: ID!)`。GraphQL 变量声明要匹配参数的标量名。Sequelize 的 `findByPk` 使用数据库原始主键，不接受这个编码字符串作为自动解码的输入。服务端知道实体名和原始主键时，可以从 `graphql-relay` 导入 `toGlobalId`，用 `toGlobalId('Task', String(id))` 生成全局 ID。

**版本冲突。** 设置 `tableOptions.version: true` 后，自动更新的输入会增加可选的 `version` 参数。传入上次读取的版本号可以检测过期数据。发生冲突时重新读取并合并变更。指定字符串作为版本字段名时，输入字段也使用该名字。

## 自动生成的操作

在 `new SGSchema('Task', { plugin: { ... } })` 中按需启用。下列操作默认关闭，名称以未设置 `name` 覆盖为例。

| 插件 | 操作 | 主要参数 | 返回的业务字段 |
| --- | --- | --- | --- |
| `singularQuery` | `task` | `id` 或可用的字段 | 单条 Task 或 null |
| `pluralQuery` | `tasks` | `condition`、`sort` 和分页参数 | `count`、`edges`、`pageInfo` |
| `addMutation` | `addTask` | `input` 中的初始化字段 | `addedTaskEdge.node` |
| `bulkAddMutation` | `bulkAddTask` | `input.values` 数组 | `addedTaskEdges` |
| `updateMutation` | `updateTask` | `input.id`、`input.values`、可选版本号 | `changedTask` |
| `deleteMutation` | `deleteTask` | `input.id` | `deletedTask` |
| `saveMutation` | `saveTask` | 同时允许初始化和更新的字段 | `savedTask` |

- 单条查询不传参数时返回 `null`。多个条件同时生效。若匹配多行，只返回一行，建议用 ID 或唯一字段定位记录。
- 单条查询允许使用可搜索的唯一字段。为兼容旧客户端，未隐藏的非唯一字段即使标记为 `searchable: false`，默认也会保留在单条查询参数中。设置 `singularQuery: { enable: true, respectSearchable: true }` 后，单条查询会排除 `searchable: false` 的字段。
- 自动列表名在实体名后追加 `s`，再将首字母小写。需要不规则复数时可配置 `pluralQuery: { enable: true, name: 'categories' }`。
- 所有 Mutation 都使用非空的 `input`，其中必须有 `clientMutationId: String!`。返回值会回显它。幂等性和重复提交检测需要业务层另行实现。
- Mutation 的 `relay` 字段可以再次访问根查询，已有同名输出优先。根查询还包括 `viewer` 和 `node`。只有在具体实体类型可从 Schema 访问时，`node` 才能正确解析该类型。
- `saveMutation` 使用 upsert 并回查。开启 `duplicateCheck`、使用 JSON 数组或依赖事务时，请先看[数据库注意事项](extensions.md#数据库注意事项)。

## 条件、排序与分页

以下操作可以在首页生成的 Schema 上执行。若要在 GraphiQL 中使用，请先让服务加载同一份 Task 定义。仓库默认 demo 使用另一组实体。

```graphql
query TaskPage($after: String, $size: Float!) {
  tasks(
    first: $size
    after: $after
    condition: [
      { done: false, priority: { betweenRange: [1, 3] } }
      { tags: { contains: "urgent" } }
    ]
    sort: [{ field: priority, order: DESC }]
  ) {
    count
    edges { cursor node { id title priority } }
    pageInfo { startCursor endCursor hasNextPage hasPreviousPage }
  }
}
```

第一次查询时，使用以下变量。

```json
{ "after": null, "size": 10 }
```

这个查询匹配“未完成且优先级在 1 到 3 之间”的任务，以及任意带 `urgent` 标签的任务。一个条件对象内的字段按 AND 组合，数组中的不同对象按 OR 组合。自定义 mapper 应向 `option.where[Op.and]` 添加子条件，见[自定义筛选](extensions.md#自定义筛选)。

| 字段 | 条件示例 | 可用操作 |
| --- | --- | --- |
| 通用标量 | `priority: { in: [1, 2] }` | `eq`、`ne`、`in`、`notIn` |
| Integer、Number、Date | `priority: { gte: 2, lte: 4 }` | 另有 `gt`、`gte`、`lt`、`lte` 和范围操作 |
| String | `title: { startsWith: "整理" }` | 另有 `like`、`notLike`、`startsWith`、`endsWith`、`substring`、`regexp`、`notRegexp` |
| Boolean | `done: false` | 直接传布尔值 |
| 数组 | `tags: { contains: "docs" }` | 判断是否包含给定元素 |

### 范围参数兼容性

原有的 `gte` 和 `lte` 可以继续组合使用。范围查询推荐写 `betweenRange: [2, 4]` 或 `notBetweenRange: [2, 4]`，两者都要求恰好两个非空端点。前者包含 2 和 4，后者排除整个闭区间。支持整数、浮点数和日期。

| 配置 | `between` / `notBetween` | `betweenRange` / `notBetweenRange` |
| --- | --- | --- |
| 默认 | 原有单值参数，`n` 等价于两个端点均为 `n` | 两个端点 |
| `pluralQuery.betweenAsList: true` | 两个端点 | 两个端点 |

例如对 `Integer` 字段，旧客户端使用 `$n: Int` 传给 `between`。若设置 `plugin: { pluralQuery: { enable: true, betweenAsList: true } }`，应同步改成 `$values: [Int]`。新旧客户端需要并行时保留默认配置，让新客户端使用 `betweenRange`。

### 游标与页大小

- 正向翻页传 `first`，下一页把 `pageInfo.endCursor` 传给 `after`。反向翻页传 `last`，上一页把 `startCursor` 传给 `before`。边界游标本身不包含在结果中。
- 两个方向都按原排序返回。默认按 `id ASC` 排序。传入多个 sort 项时按数组顺序排序，省略方向使用 `ASC`，未指定主键时再以 `id ASC` 打破平局。
- Schema 中 `first` 与 `last` 是 `Float`，执行时只接受非负安全整数。传 0 返回空页。省略页大小时默认 100 条。仅提供 `before` 时取边界前的最后 100 条。显式传 `first: null` 做正向分页会取消默认上限。
- 列表游标是表示行位置的数字字符串。请使用查询返回的游标，避免把实体 ID、变更结果的 edge cursor 和列表游标混用。只在还有下一页且本页有记录时继续请求。改变筛选或排序后从首页开始。
- `count` 是满足条件的总数。若只需要页信息，可以单独选择 `pageInfo`。游标按偏移量计算，在连续翻页间增删数据可能改变位置。

## 查看真实 Schema

使用 `const { printSchema } = require('graphql')` 和 `console.log(printSchema(schema))` 查看当前生成的 SDL。自定义字段名、插件开关、可空性或版本字段发生变化后，以 SDL 中的参数类型为准。建议在应用启动时运行 `assertValidSchema(schema)`，并为每次 GraphQL 执行创建独立的 `contextValue`。
