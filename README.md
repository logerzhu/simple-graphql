# simple-graphql

用一份实体定义构建 Sequelize 模型，按需生成 GraphQL Schema。后台任务可以直接读写数据库，API 服务可以在同一套模型上添加查询、Mutation 和订阅。

| 我想做什么 | 从哪里开始 |
| --- | --- |
| 只使用 Sequelize | [安装](#安装) · [第一个模型](#第一个模型) |
| 在注册表上生成 GraphQL Schema | [添加 GraphQL 接口](#添加-graphql-接口) |
| 配置列、关联、UUID 和自定义类型 | [模型与数据类型](guides/models.md) |
| 编写查询、分页、筛选和增删改操作 | [GraphQL 操作指南](guides/graphql.md) |
| 自定义操作、服务、插件、Hook 和缓存 | [扩展与运行维护](guides/extensions.md) |
| 继续使用原有项目 | [旧入口与迁移](#旧入口与迁移) · [范围参数兼容性](guides/graphql.md#范围参数兼容性) |
| 运行演示或排查错误 | [本地开发](#本地开发) · [故障排查](guides/extensions.md#故障排查) |

## 安装

推荐用 Node.js 24 运行以下示例。示例使用 SQLite 内存库，进程结束后数据自动消失。

```sh
npm install simple-graphql "sequelize@^6.37.8" "sqlite3@^6.0.1"
```

本文对应本仓库当前源码。若已安装的包没有 `/core`、`/sequelize` 或 `/graphql` 入口，可先在仓库根目录执行 `npm install` 和 `npm run build`，直接在仓库根目录运行示例。也可执行 `npm pack`，在另一个项目中用生成的本地 `.tgz` 文件路径替换安装命令中的 `simple-graphql`。

只构建模型时请从 `simple-graphql/core` 和 `simple-graphql/sequelize` 导入，无需安装 GraphQL 或 Relay。使用 MySQL 时安装 `mysql2`，使用 PostgreSQL 时安装 `pg` 和 `pg-hstore`，并相应调整连接配置。

## 第一个模型

将以下内容保存为 `models.cjs`。这里提前声明了可供 API 使用的插件，但运行这个文件只会创建模型、建表并读写数据。

```js
const { Sequelize } = require('sequelize')
const { SGSchema, compileModels } = require('simple-graphql/core')
const { registerModels } = require('simple-graphql/sequelize')

function defineTask() {
  return new SGSchema('Task', {
    tableOptions: { version: true },
    plugin: {
      singularQuery: { enable: true, respectSearchable: true },
      pluralQuery: { enable: true },
      addMutation: { enable: true },
      updateMutation: { enable: true },
      deleteMutation: { enable: true }
    }
  }).fields({
    title: { type: 'String', nullable: false },
    priority: { type: 'Integer' },
    done: { type: 'Boolean', metadata: { column: { defaultValue: false } } },
    tags: { elements: { type: 'String' } }
  })
}

function openDatabase() {
  return new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
}

const plan = compileModels({ schemas: [defineTask()] })

async function withTasks(run) {
  const sequelize = openDatabase()
  try {
    const registry = registerModels({ sequelize, plan })
    await sequelize.sync() // 仅用于本例的空白内存库
    const { Task } = registry.models
    await Task.create({ title: '整理文档', priority: 2, tags: ['docs'] })
    return await run(registry)
  } finally {
    await sequelize.close()
  }
}

module.exports = { defineTask, openDatabase, withTasks }

if (require.main === module) {
  withTasks(async ({ models }) => {
    const task = await models.Task.findOne({ where: { priority: 2 } })
    console.log(task.get('title'), task.get('done'))
  }).catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
```

执行 `node models.cjs`，预期输出 `整理文档 false`。实际服务通常在启动时注册一次模型，在退出时关闭连接。数据库连接、建表、迁移和关闭均由调用方负责。

## 添加 GraphQL 接口

安装 GraphQL 和 Relay。下面使用 GraphQL 17，已有 GraphQL 16 项目可将第一项换成 `graphql@^16.16.0`。

```sh
npm install "graphql@^17.2.0" "graphql-relay@^0.11.0"
```

将以下内容保存为同目录下的 `api.cjs`。它通过 `models.cjs` 创建注册表，同时查询自动生成的 `tasks` 和自定义的 `taskCount`。无需启动 HTTP 服务。

```js
const { graphql, assertValidSchema } = require('graphql')
const { buildOperationSchema } = require('simple-graphql/graphql')
const { withTasks } = require('./models.cjs')

withTasks(async registry => {
  const schema = buildOperationSchema({
    registry,
    operations: {
      queries: {
        taskCount: {
          output: { type: 'Integer' },
          resolve: async () => registry.models.Task.count()
        }
      }
    }
  })
  assertValidSchema(schema)
  const result = await graphql({
    schema,
    source: `{
      taskCount
      tasks(first: 5, condition: [{ tags: { contains: "docs" } }]) {
        edges { node { title done } }
      }
    }`,
    contextValue: {}
  })
  if (result.errors?.length) throw result.errors[0]
  console.log(JSON.stringify(result.data, null, 2))
}).catch(error => {
  console.error(error)
  process.exitCode = 1
})
```

运行 `node api.cjs`，会得到以下数据。

```json
{
  "taskCount": 1,
  "tasks": {
    "edges": [
      { "node": { "title": "整理文档", "done": false } }
    ]
  }
}
```

每次执行示例都会创建新的内存库。需要连续执行增删改查时，请在同一个 `withTasks` 回调中执行。[完整 CRUD 示例](guides/graphql.md)演示了如何复用全局 ID 和版本号。

## 构建入口

| 入口 | 调用 | 返回值与时机 |
| --- | --- | --- |
| `simple-graphql/core` | `compileModels(config, options?)` | 校验并复制定义，得到可跨连接复用的计划 |
| `simple-graphql/sequelize` | `registerModels({ sequelize, plan, plugins? })` | 在指定连接上注册模型、关联、插件和服务，得到注册表 |
| `simple-graphql/sequelize` | `buildModelContext(sequelize, config, options?)` | 无需复用计划时，一步得到注册表 |
| `simple-graphql/graphql` | `buildOperationSchema({ registry, operations?, scalarTypes? })` | 用已有注册表构建 `GraphQLSchema`，不重复注册模型 |
| `simple-graphql` | `buildGraphQLContext(sequelize, config, options?)` | 兼容旧项目，一次返回 `{ graphQLSchema, sgContext }` |

## 旧入口与迁移

已有应用可以保留原有调用。下面是可从其他 TypeScript 文件导入的工厂。

```ts
import type { Sequelize } from 'sequelize'
import { SGSchema, buildGraphQLContext } from 'simple-graphql'

export function createApi(sequelize: Sequelize) {
  const task = new SGSchema('Task', {
    plugin: { singularQuery: { enable: true } }
  }).fields({ title: { type: 'String' } })
  return buildGraphQLContext(sequelize, { schemas: [task] }, {})
}
```

逐步迁移时，先将不需要 GraphQL 的进程切换到 `buildModelContext`。API 进程再将原来的配置交给 `compileModels`，注册后调用 `buildOperationSchema`。注意以下差异。

- 新入口复制实体定义。检查插件生成的字段时，读取 `registry.schemas.Task`。旧入口保持原实体引用。
- 如果自定义插件在 `applyToModel` 中读取 GraphQL 的 `outputType`，先保留旧入口，或将相关逻辑移到 Schema 构建后。
- 同一连接上的同一批模型只注册一次。已经有注册表时，直接调用 `buildOperationSchema`，不要再调用旧入口。

## 本地开发

在仓库根目录运行下列命令。

```sh
npm install
npm run build
npm test -- --runInBand
npm run demo
```

- [GraphiQL 与 HTTP 接口](http://localhost:4000/graphql) 和 WebSocket 接口 `ws://localhost:4000/graphql-ws` 共用 4000 端口。
- 演示服务使用内存 SQLite，启动时执行 `sync({ force: true })` 并写入样例数据。**不要把演示配置指向已有业务库。**
- 可在 GraphiQL 运行 `{ viewer { id } }` 检查服务是否启动。用 Ctrl+C 结束进程。
- [扩展与运行维护](guides/extensions.md)列出了缓存边界、数据库差异和故障排查方法。

## 许可证

[MIT](LICENSE)
