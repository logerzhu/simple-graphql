# 模型与数据类型

[回到首页](../README.md) · [GraphQL 操作](graphql.md) · [扩展与运行维护](extensions.md)

[选择构建方式](#选择构建方式) · [字段与数据库列](#字段与数据库列) · [关联与计算字段](#关联与计算字段) · [自定义列与 GraphQL 类型](#自定义列与-graphql-类型)

## 选择构建方式

| 场景 | 推荐方式 |
| --- | --- |
| 一个服务、一条连接，只注册一次 | `buildModelContext(sequelize, config, options?)` |
| 相同的实体定义用于多条连接 | 先 `compileModels(config, options?)`，再为每条连接调用 `registerModels({ sequelize, plan })` |
| 已有注册表，需要给同一进程增加 API | `buildOperationSchema({ registry })` |
| 旧插件在注册模型时读取 GraphQL 类型 | 保留 `buildGraphQLContext`，先迁移插件再拆分构建 |

`SGSchema` 对应一个 Sequelize 模型。`BaseSGSchema` 可以收集字段和操作，不会单独创建数据库模型。实体名同时用于模型查找和生成 GraphQL 类型名，建议使用 `Task`、`User` 等合法的 GraphQL 名称。数据库表名可单独设置。

### 计划的生命周期

1. `compileModels` 检查实体重名和命名类型的别名循环，复制可编辑的实体定义。不连接数据库，不执行插件，不检查所有 GraphQL 操作。
2. `registerModels` 应用定义插件，创建模型、关联、模型插件与服务。返回的 `registry` 提供 `sequelize`、`models`、`schemas`、`services` 和 `typeConfig(name)`。
3. 同一个计划对象和同一连接再次注册，返回同一个注册表。重新调用 `compileModels` 会产生另一个计划，即使内容相同。新计划不能覆盖该连接上已有的同名模型。
4. 跨连接时，每次注册都取得独立工作副本。显式设置的 `schema.sequelize` 优先于默认连接。连接、插件实例及其他外部对象可能仍被共享。有状态插件建议通过 `registerModels({ sequelize, plan, plugins })` 按环境创建。重复注册时省略 `plugins` 或传入同一组实例，顺序也要一致。
5. 注册失败时，新入口尝试移除本次已注册的模型。插件造成的外部副作用由插件自行清理。调用方负责连接和表结构的生命周期。

完整配置使用 `compileModels({ schemas, types, dataTypes, services, plugins, hooks, queries, mutations, subscriptions }, options)`。只有实体和存储类型时可简写成 `compileModels(schemas, storageTypes)`。第二种写法的数组可以混用带 `definition` 的命名数据类型和带 `columnOptions` 的列类型。

## 字段与数据库列

下表为默认映射，实际 SQL 类型随数据库方言变化。

| 声明 | GraphQL 输出 | Sequelize 列 |
| --- | --- | --- |
| `{ type: 'String' }` | `String` | `STRING` |
| `{ type: 'Integer' }` | `Int` | `INTEGER` |
| `{ type: 'Number' }` | `Float` | `DOUBLE` |
| `{ type: 'Boolean' }` | `Boolean` | `BOOLEAN` |
| `{ type: 'Date' }` | `Date`，以 ISO 字符串返回 | `DATE(6)` |
| `{ type: 'JSON' }` | `Json` | `JSON` |
| `{ type: 'Id' }` | `ID` | `INTEGER` |
| `{ enum: ['Open', 'Done'] }` | 生成枚举类型 | `STRING(191)` |
| `{ elements: { type: 'String' } }` | `[String]` | `JSON` |
| `{ properties: { path: { type: 'String' } } }` | 生成对象类型 | `JSON` |
| `{ type: 'User' }`，且已注册 User | `User`，输入用 `UserId` | 关联外键，例如 `ownerId` |

字段定义支持类似 [JSON Typedef](https://jsontypedef.com/) 的结构。使用表中的已实现形式。不要假定声明里的所有 JTD 形式都能自动转换为 GraphQL，例如 `values` 映射尚未实现。

### 常用配置

```ts
import { DataTypes } from 'sequelize'
import { SGSchema } from 'simple-graphql/core'

export const document = new SGSchema('Document', {
  tableOptions: {
    tableName: 'documents',
    primaryKey: {
      field: 'id',
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      autoIncrement: false
    },
    version: true,
    paranoid: true,
    indexes: [{ fields: ['createdAt'] }]
  }
}).fields({
  title: { type: 'String', nullable: false },
  slug: {
    type: 'String',
    metadata: {
      column: { field: 'public_slug', unique: true },
      graphql: { updatable: false }
    }
  },
  internalNote: {
    type: 'String',
    metadata: { graphql: { hidden: true } }
  }
})
```

- `nullable: false` 使普通列默认不允许空值，GraphQL 中对应字段也会加非空约束。`metadata.column` 可覆盖普通列的 Sequelize 选项。检查数据库约束是否与 API 一致。
- `metadata.column.defaultValue` 控制模型默认值。`metadata.graphql.defaultValue` 控制 GraphQL 输入默认值。后者可以传 `false`、`0`、空字符串或 `null`，函数形式会被忽略。数据库默认值不会自动让 GraphQL 的必填参数变成可选。
- `metadata.graphql.hidden` 隐藏自动生成的字段。`initializable: false` 和 `updatable: false` 分别阻止自动创建、更新输入使用该字段。`searchable: false` 从列表筛选中排除该字段。单条查询的兼容策略见[查询指南](graphql.md)。
- `tableOptions.version: true` 使用 `version`，字符串可以指定其他版本字段名。`paranoid: true` 配合时间戳使用软删除。若显式关闭 `timestamps`，也应评估是否要设置 `plugin.timestamp.enable: false`，避免插件仍然声明时间字段。
- 自定义主键的模型属性仍叫 `id`，`field` 指向物理列。UUID 在运行时是字符串。当前基础类 `SGModel.id` 的类型声明仍为 `number`，应用应以实际主键定义为准，避免对 UUID 做数值转换。

## 关联与计算字段

下面的示例需要安装[首页所列的 GraphQL 和 Relay 依赖](../README.md#添加-graphql-接口)。将代码保存为 `relations.cjs`，与首页的 `models.cjs` 放在一起。它为任务添加所属用户，再从用户反向读取任务。

```js
const { graphql } = require('graphql')
const { SGSchema, buildModelContext } = require('simple-graphql/sequelize')
const { buildOperationSchema } = require('simple-graphql/graphql')
const { openDatabase } = require('./models.cjs')

async function main() {
  const db = openDatabase()
  try {
    const user = new SGSchema('User', {
      plugin: { singularQuery: { enable: true } }
    }).fields({
      name: { type: 'String', nullable: false }
    }).hasMany({
      tasks: { target: 'Task', foreignField: 'owner', outputStructure: 'Array' }
    })

    const task = new SGSchema('Task').fields({
      title: { type: 'String', nullable: false },
      owner: { type: 'User', nullable: false }
    }).links({
      label: {
        output: { type: 'String' },
        dependentFields: ['title'],
        resolve: async row => '[' + row.title + ']'
      }
    })

    const registry = buildModelContext(db, { schemas: [user, task] })
    await db.sync()
    const alice = await registry.models.User.create({ name: 'Alice' })
    await registry.models.Task.create({ ownerId: alice.id, title: '校对' })

    const result = await graphql({
      schema: buildOperationSchema({ registry }),
      source: '{ user(name: "Alice") { name tasks { label } } }',
      contextValue: {}
    })
    if (result.errors?.length) throw result.errors[0]
    console.log(JSON.stringify(result.data))
  } finally {
    await db.close()
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
```

运行 `node relations.cjs`，预期得到 `{"user":{"name":"Alice","tasks":[{"label":"[校对]"}]}}`。

- `Task.owner` 引用 `User`，注册时生成 `belongsTo`。写入 Sequelize 时使用原始主键 `ownerId`，通过自动生成的 GraphQL Mutation 写入时传 User 的全局 ID。
- `foreignField: 'owner'` 指向目标实体上的字段名。默认外键属性为 `ownerId`，不要再给 `foreignField` 追加 `Id`。自定义列名和反向关联一起使用时，核对两侧的外键配置。
- `hasMany` 默认生成 Connection，查询形状为 `tasks { edges { node { title } } }`。设置 `outputStructure: 'Array'` 后直接查询 `tasks { title }`。`hasOne` 返回单个关联对象。`belongsToMany` 用于 Sequelize 多对多关联，按需用 `links` 显式定义 GraphQL 输出。
- `links` 不创建数据库列。声明 `dependentFields` 后，查询规划器会加载计算所需字段，即使客户端没有直接选择这些字段。也可以使用点路径，例如 `owner.name`。以 `methods({...})` 和 `statics({...})` 分别向模型实例和模型类添加方法。
- 用 `Model.getAttributes()`、`Model.associations` 和实际表结构共同核对外键、索引及删除策略。定义反向关联时也要核对约束，尤其是显式传入 `constraints` 的场景。

## 自定义列与 GraphQL 类型

`types` 适合直接描述数据库列及标量。`dataTypes` 适合在已有类型上定义别名，或复用对象、枚举和列表结构。下面用 `Slug` 承担列映射，在 API 进程首次构建时把它绑定到 `GraphQLString`。

```ts
import { DataTypes, Sequelize } from 'sequelize'
import { compileModels, SGSchema } from 'simple-graphql/core'
import { registerModels } from 'simple-graphql/sequelize'

export function registerArticles(sequelize: Sequelize) {
  const article = new SGSchema('Article', {
    plugin: { singularQuery: { enable: true } }
  }).fields({
    slug: { type: 'Slug' },
    summary: { type: 'Summary' }
  })
  const plan = compileModels([article], [
    { name: 'Slug', columnOptions: { type: DataTypes.STRING(48) } },
    { name: 'Summary', definition: { type: 'String' } }
  ])
  return registerModels({ sequelize, plan })
}

export async function articleApi(registry: ReturnType<typeof registerArticles>) {
  const { GraphQLString } = await import('graphql')
  const { buildOperationSchema } = await import('simple-graphql/graphql')
  return buildOperationSchema({
    registry,
    scalarTypes: [
      { name: 'Slug', inputType: GraphQLString, outputType: GraphQLString }
    ]
  })
}
```

首次构建成功后，同一注册表的后续调用应省略 `scalarTypes`，或传入按原顺序排列的同一组对象。重新创建一组内容相同的对象也会被视为更换绑定。绑定成功后，`registry.typeConfig('Slug')` 同时提供存储和 GraphQL 类型。绑定阶段不会重写列类型。如果首次构建因缺失 GraphQL 类型抛错，可以补齐后用原注册表重试。

### 联合类型

可以在 `dataTypes` 里定义 `{ name: 'Choice', definition: { discriminator: 'variant', mapping: { text: { type: 'String' }, owner: { type: 'User' } } } }`，再用 `{ type: 'Choice' }` 声明字段。当前输入约定使用 `variant` 和 `value`。例如 `{ "variant": "text", "value": "校对" }`。实体分支传对应实体的全局 ID。查询输出使用内联片段，例如 `choice { ... on _Union_String { variant value } }`。

在持久化实体字段中使用联合类型前，应验证所有分支的字面量、变量、空值和未知类型。示例见仓库的 `__tests__/dataType/union-test.tsx`。
