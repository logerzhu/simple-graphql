# 扩展与运行维护

[回到首页](../README.md) · [模型与数据类型](models.md) · [GraphQL 操作](graphql.md)

[配置放在哪里](#配置放在哪里) · [服务、Hook 与事务](#服务hook-与事务) · [自定义筛选](#自定义筛选) · [插件](#插件) · [查询缓存与请求隔离](#查询缓存与请求隔离) · [HTTP 与订阅](#http-与订阅) · [数据库注意事项](#数据库注意事项) · [故障排查](#故障排查)

## 配置放在哪里

| 需求 | 配置位置 |
| --- | --- |
| 所有模型共用的默认插件参数 | 构建选项 `options.defaultPlugin` |
| 单个实体的列、关联和插件 | `new SGSchema(name, { tableOptions, plugin })` 与 `.fields()` 等方法 |
| 多个 Schema 共用的操作、Hook、插件、服务和类型 | `compileModels(config, options)` 或 `buildModelContext(db, config, options)` 的 config |
| 只在本次生成的 Schema 中暴露的操作 | `buildOperationSchema({ registry, operations })` |
| 仅 API 需要的输入输出标量 | 首次调用 `buildOperationSchema` 的 `scalarTypes` |
| 用户身份、请求级加载器、追踪标识 | 每次调用 GraphQL 的 `contextValue` |

操作也可注册在实体的 `.queries()`、`.mutations()`、`.subscriptions()` 上。构建时，实体操作、全局配置和本次附加操作进入同一个根类型。附加操作不能覆盖已注册的同名操作。同类操作应保持名称唯一，并避开内置的 `viewer` 和 `node`。本次附加的操作不会写回注册表。

## 服务、Hook 与事务

先安装[首页所列的 GraphQL 和 Relay 依赖](../README.md#添加-graphql-接口)。下面用 Hook 检查写入权限，再由服务在事务里创建任务。将代码保存为 `service.cjs`，与首页的 `models.cjs` 放在同一目录。

```js
const { graphql } = require('graphql')
const { SGSchema, SGService, buildModelContext } = require('simple-graphql/sequelize')
const { buildOperationSchema } = require('simple-graphql/graphql')
const { openDatabase } = require('./models.cjs')

class TaskService extends SGService {
  async create(title) {
    const { sequelize, models } = this.getSGContext()
    return sequelize.transaction(async transaction => {
      const row = await models.Task.create({ title }, { transaction })
      return { title: row.get('title') }
    })
  }
}

async function main() {
  const db = openDatabase()
  try {
    const registry = buildModelContext(db, {
      schemas: [
        new SGSchema('Task').fields({ title: { type: 'String', nullable: false } })
      ],
      services: [TaskService],
      hooks: [{
        name: 'requireWriter',
        priority: 100,
        filter: target => target.type === 'mutation' && target.name === 'createTask',
        hook: async (_target, { context }, next) => {
          if (!context.canWrite) throw new Error('没有写入权限')
          return next()
        }
      }],
      mutations: {
        createTask: {
          input: { title: { type: 'String', nullable: false } },
          output: { title: { type: 'String', nullable: false } },
          mutateAndGetPayload: async ({ title }, _context, _info, sg) =>
            sg.services.TaskService.create(title)
        }
      }
    })
    await db.sync()
    const schema = buildOperationSchema({ registry })
    const source = `mutation ($input: CreateTaskInput!) {
      createTask(input: $input) { title clientMutationId }
    }`
    for (const canWrite of [false, true]) {
      const result = await graphql({
        schema, source,
        variableValues: {
          input: { title: '检查文档', clientMutationId: canWrite ? 'yes' : 'no' }
        },
        contextValue: { canWrite }
      })
      console.log(result.errors?.[0]?.message ?? result.data.createTask.title)
    }
    console.log('rows', await registry.models.Task.count())
  } finally {
    await db.close()
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
```

执行 `node service.cjs`。第一次调用被拦截，第二次才写入数据。

```text
没有写入权限
检查文档
rows 1
```

### 调用约定

- 服务以类名为键，每个注册表实例化一次。构造函数无参，`getSGContext()` 在构造后注入。请在服务方法里读取上下文。不要把请求身份或事务保存在共享服务实例上。
- 根查询的 `resolve`、Mutation 的 `mutateAndGetPayload` 和订阅的 `subscribe` 接收 `(args, context, info, sgContext)`。Mutation 的第一个参数已解开外层 `input`，可直接读取 `args.title`。
- 计算字段的 `resolve` 接收 `(source, args, context, info, sgContext)`。`context` 对应这次请求，`sgContext` 访问注册表的模型与服务。
- Hook 的 `filter(target)` 在构建解析器时决定匹配范围。运行时的 `hook(target, invokeInfo, next)` 才能读取请求身份。优先级高的 Hook 先进入、后返回。需要继续时返回 `next()`，需要改写结果时先 `await next()`。操作上的 `hookOptions[hook.name]` 可从 `target.options` 读取。
- 示例直接提供 `canWrite` 以演示分支。真实服务应根据认证结果创建上下文。按用户或组织限定数据范围时，还应把相应条件传给数据库查询。
- 库不会给每个 Mutation 自动开启事务。推荐像上例一样显式传递 `transaction`，并在回调返回前等待所有决定成功与否的读写。数据库操作失败或必要的回查返回空值时，应在事务回调内抛错。GraphQL 的输出字段可能在事务提交后才解析。

## 自定义筛选

以下 TypeScript 片段注册 `tasks(condition: [{ minPriority: 2 }])`。把函数返回的实体放入构建配置的 `schemas`。这里使用符号运算符，完整条件追加到 `Op.and`，以便和同组其他字段一起生效。

```ts
import { Op } from 'sequelize'
import { SGSchema } from 'simple-graphql/sequelize'

export function taskWithFilter() {
  return new SGSchema('Task', {
    plugin: {
      pluralQuery: {
        enable: true,
        conditionFields: {
          minPriority: {
            type: 'Integer',
            metadata: {
              graphql: {
                mapper(option, value) {
                  if (value == null) return
                  const filters = (option.where[Op.and] ??= [])
                  filters.push({ priority: { [Op.gte]: value } })
                }
              }
            }
          }
        }
      }
    }
  }).fields({ priority: { type: 'Integer' } })
}
```

框架会遍历已注册的筛选字段。处理未传值的情况时，注意保留 `0` 和 `false`。不要只设置 `option.where.priority`，列表插件汇总的是 `Op.and` 中的条件。额外筛选参数不一定对应实际列，排序时请选择真实字段。

## 插件

插件在构建期间改变定义或模型。Hook 在请求执行时运行。内置插件的默认行为如下。

| 插件 | 默认值 | 用途 |
| --- | --- | --- |
| `timestamp` | 开启 | 添加时间字段声明，软删除模型还会声明 `deletedAt` |
| `version` | 开启 | 仅在配置 `tableOptions.version` 时声明版本字段 |
| `genHasOneLink`、`genHasManyLink` | 开启 | 为未隐藏的关联生成计算字段 |
| `cache` | 开启 | 添加 `withCache()`、`clearCache()` 和写入失效逻辑 |
| 查询与增删改插件 | 关闭 | 见[自动生成的操作](graphql.md#自动生成的操作) |

同名插件的配置按 **实体配置 → 构建选项 defaultPlugin → 插件 defaultOptions** 的顺序取首个已定义的对象，不会逐属性合并。若覆盖了默认配置，记得写 `enable: true`。使用 `enable: false` 显式关闭。优先级数值越大越先执行。

```ts
import { type SGPluginConfig, SGSchema, compileModels } from 'simple-graphql/sequelize'

const origin: SGPluginConfig = {
  name: 'origin',
  priority: 110,
  defaultOptions: schema => ({ enable: schema.name === 'Task' }),
  applyToSchema(schema) {
    schema.fields({ source: { type: 'String' } })
  },
  applyToModel(model) {
    model.addHook('beforeCreate', row => {
      if (row.get('source') == null) row.set('source', 'web')
    })
  }
}

export const plan = compileModels(
  { schemas: [new SGSchema('Task')], plugins: [origin] },
  { defaultPlugin: { cache: { enable: true, prefix: 'tasks', expire: 60 } } }
)
```

`defaultOptions` 函数在一次构建中对同一个插件和实体只求值一次，定义阶段与模型阶段共享结果。需要先于自动 CRUD 插件增加字段时，应设置更高的优先级。

## 查询缓存与请求隔离

- 普通的 `Model.findOne()` 和 `Model.findAll()` 仍是 Sequelize 调用。启用缓存插件后，显式使用 `Model.withCache().findOne(options)`、`findAll(options)` 或 `count(options)` 才进入相应缓存路径。部分生成的查询会自动选择这些方法。
- 内置 `LruCacheManager` 默认容量为 1000 个键，缓存仅存在于当前进程。`expire` 单位为秒，正数表示过期时间，省略或 0 表示不按时间过期。可以传入 `cacheManager` 自定义实现，其接口为异步 `get(key)`、`set(key, value, expire?)` 和 `del(pattern)`。未命中时返回 `undefined`。
- 使用不同数据库、环境或租户时分配独立的缓存前缀或管理器。跨前缀或跨管理器的关联查询、事务内读取、锁定查询和无法可靠生成缓存键的查询会绕过共享缓存。
- 显式设置 `cache: { enable: false }` 后，不要假设模型仍有 `withCache()`。同一请求的 GraphQL 加载器仍可复用读取结果，写入模型后失效。每次请求使用新的 `contextValue`，不要在多个用户之间共享。
- 模型写入 Hook 触发失效。使用事务时在提交后处理。直接执行 SQL、跳过 Hook 或其他进程写入时，当前进程可能仍有旧值。需要时调用启用了缓存的模型的 `await Model.clearCache()`，并自行协调跨进程失效。

## HTTP 与订阅

库生成标准 GraphQL Schema。HTTP 路由、WebSocket 协议和身份认证由宿主应用负责。在运行首页示例的目录里执行 `npm install express graphql-yoga`，将下例保存为 `server.cjs`，执行 `node server.cjs`。这个本地示例仅监听回环地址，按 Ctrl+C 后关闭 HTTP 服务和数据库。

```js
const express = require('express')
const { createYoga } = require('graphql-yoga')
const { buildOperationSchema } = require('simple-graphql/graphql')
const { withTasks } = require('./models.cjs')

withTasks(async registry => {
  const app = express()
  const yoga = createYoga({
    schema: buildOperationSchema({ registry }),
    graphqlEndpoint: '/graphql',
    context: () => ({ dataloaderMap: {} })
  })
  app.use(yoga.graphqlEndpoint, yoga)
  await new Promise((resolve, reject) => {
    const server = app.listen(4000, '127.0.0.1', () => {
      console.log('http://127.0.0.1:4000/graphql')
    })
    server.on('error', reject)
    process.once('SIGINT', () => server.close(resolve))
  })
}).catch(error => {
  console.error(error)
  process.exitCode = 1
})
```

打开 [本地 GraphiQL](http://127.0.0.1:4000/graphql)，执行 `{ tasks { count } }`，预期为 1。该示例只提供 HTTP 服务。要尝试 WebSocket 订阅，请先关闭它，避免和仓库 demo 占用同一端口。

订阅通过 `subscriptions` 配置，`subscribe` 可以是异步生成器。仓库的 `demo/index.ts` 在 `/graphql-ws` 上使用 `graphql-ws` 接收 WebSocket 连接。在仓库根目录运行 `npm run demo` 后，在支持该协议的客户端执行以下订阅。

```graphql
subscription {
  greetings(name: "Alice")
}
```

对应的 `demo/definition/schema/UserProfile.ts` 会逐条发出问候。HTTP 返回成功时仍应检查 GraphQL 响应里的 `errors`、`data` 和预期操作字段。对于写请求，结果未知时先核实是否已提交。

## 数据库注意事项

| 场景 | 使用建议 |
| --- | --- |
| 数组元素匹配 | 列表使用 `contains`。单条查询直接传数组可能变成 SQL 的 IN，不能假定它比较整个 JSON 数组。 |
| `duplicateCheck` | 先查再写无法保证并发唯一性。用数据库唯一约束保护业务键。含 JSON 数组的输入可能无法正确查重。 |
| `saveMutation` | 当前实现 upsert 后按全部输入字段回查，含 JSON 数组可能已写入却返回空值或错误。事务 Hook 也可能先于嵌套回查结束。关键写入可使用自定义 Mutation，显式等待写入并按唯一键回查。 |
| MySQL 自引用 | 在默认 RESTRICT 约束下，记录引用自身时删除可能被拒绝。检查业务规则、外键可空性和其他引用，不要全局关闭外键检查。 |
| 排序和字符串匹配 | 各方言默认的 NULL 排序、大小写比较、正则支持可能不同。SQLite 环境未注册 REGEXP 函数时，正则条件会报错。 |

## 故障排查

| 现象 | 检查步骤 |
| --- | --- |
| 找不到 `simple-graphql/core` | 检查实际安装包的 `exports`。从源码使用时先构建，确认使用了本次生成的包。 |
| 找不到 `graphql` 或 `graphql-relay` | 仅使用模型时从子路径导入。需要 Schema 时安装两个可选依赖。运行 `npm ls simple-graphql sequelize graphql graphql-relay` 检查重复安装。 |
| `Model ... is already registered` | 保存并复用原注册表，或用原计划对象和原连接再次调用 `registerModels`。 |
| `Cannot change plugins` / `GraphQL types are already bound` | 在首次注册或首次生成 Schema 时提供完整配置。后续省略可选参数，或复用原实例和顺序。 |
| `Missing GraphQL output type` | 检查自定义类型名，确保输出字段有 `outputType`。需要作为输入时也要配置 `inputType`。 |
| `Incorrect globalId type` | 检查实体名与全局 ID 的类型是否匹配，避免传入原始数字或其他实体的 ID。 |
| 没有预期的操作或字段 | 用 `printSchema` 确认实际名称，再检查插件开关、`hidden`、`initializable`、`updatable` 及实体是否被传入构建配置。 |
| 计算字段缺数据 | 为 `links` 声明完整的 `dependentFields`。检查外键字段与点路径对应的关联名称。 |
