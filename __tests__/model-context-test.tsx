import { graphql, GraphQLString, printSchema, validateSchema } from 'graphql'
import { DataTypes, Sequelize } from 'sequelize'
import { SGSchema, compileModels } from '../src/core'
import {
  registerModels,
  buildModelContext,
  SGService,
  SGPluginConfig,
  SGBuildConfig
} from '../src/sequelize'
import { buildGraphQLContext, buildOperationSchema } from '../src/graphql'

const databases: Sequelize[] = []
function open() {
  const db = new Sequelize({
    dialect: 'sqlite',
    storage: ':memory:',
    logging: false
  })
  databases.push(db)
  return db
}
afterEach(async () => {
  await Promise.all(databases.splice(0).map((db) => db.close()))
})

function taskConfig(): SGBuildConfig {
  const owner = new SGSchema('Owner', {
    tableOptions: {
      primaryKey: {
        field: 'owner_key',
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4
      },
      version: true
    }
  }).fields({ name: { type: 'String' } })
  const task = new SGSchema('Task', {
    tableOptions: { version: false, underscored: true },
    plugin: {
      singularQuery: { enable: true },
      pluralQuery: { enable: true },
      addMutation: { enable: true }
    }
  })
    .fields({
      owner: { type: 'Owner', metadata: { column: { constraints: false } } },
      file: { type: 'File' },
      tags: { elements: { type: 'String' } },
      status: { enum: ['Waiting', 'Completed'] },
      startedAt: { type: 'Date' }
    })
    .methods({
      label() {
        return this.status
      }
    })
    .statics({ kind: () => 'task' })
  return {
    schemas: [owner, task],
    dataTypes: [
      { name: 'File', definition: { properties: { path: { type: 'String' } } } }
    ]
  }
}

test('core 和 sequelize 入口在没有 GraphQL 与 Relay 时也能编译、注册模型', () => {
  const reject = () => {
    throw new Error('Unexpected GraphQL import')
  }
  jest.doMock('graphql', reject)
  jest.doMock('graphql-relay', reject)
  try {
    jest.isolateModules(() => {
      const core: typeof import('../src/core') = require('../src/core')
      const orm: typeof import('../src/sequelize') = require('../src/sequelize')
      const db = open()
      const registry = orm.registerModels({
        sequelize: db,
        plan: core.compileModels({
          schemas: [
            new core.SGSchema('Message', {
              plugin: { addMutation: { enable: true } }
            }).fields({
              subject: { type: 'String' },
              value: { type: 'JSON' }
            })
          ]
        })
      })
      expect(String(registry.models.Message.getAttributes().value.type)).toBe(
        'JSON'
      )
      expect(registry.typeConfig('Message')?.outputType).toBeUndefined()
    })
  } finally {
    jest.dontMock('graphql')
    jest.dontMock('graphql-relay')
  }
})

test('独立注册完成后可以先读写数据，延迟绑定 Schema 可查询同一记录', async () => {
  const db = open()
  const define = jest.spyOn(db, 'define')
  const registry = buildModelContext(db, taskConfig())
  const { Owner, Task } = registry.models
  expect(Object.keys(registry.models)).toEqual(['Owner', 'Task'])
  expect(Owner.getAttributes().version.defaultValue).toBe(0)
  expect(Task.getAttributes()).not.toHaveProperty('version')
  expect(Task.getAttributes().ownerId.field).toBe('owner_id')
  expect(String(Task.getAttributes().ownerId.type)).toBe(
    String(Owner.getAttributes().id.type)
  )
  expect(Task.associations.owner.target).toBe(Owner)
  expect(Task.getSGContext()).toBe(registry)
  expect(registry.typeConfig('File')?.columnOptions).toBeDefined()
  expect(registry.typeConfig('File')?.outputType).toBeUndefined()
  await db.sync()
  const owner = await Owner.create({ name: 'Alice' })
  expect(typeof owner.id).toBe('string')
  const task = await Task.create({
    ownerId: owner.id,
    file: { path: 'book.pdf' },
    tags: ['en'],
    status: 'Waiting'
  })
  expect(task['label']()).toBe('Waiting')
  expect(Task['kind']()).toBe('task')
  const schema = buildOperationSchema({ registry })
  expect(validateSchema(schema)).toEqual([])
  expect(String(registry.typeConfig('File')?.outputType)).toBe('File')
  const result = await graphql({
    schema,
    source:
      '{tasks(first:1){count edges{node{owner{name} file{path} tags status}}}}',
    contextValue: {}
  })
  expect(result.errors).toBeUndefined()
  expect(result.data).toEqual({
    tasks: {
      count: 1,
      edges: [
        {
          node: {
            owner: { name: 'Alice' },
            file: { path: 'book.pdf' },
            tags: ['en'],
            status: 'Waiting'
          }
        }
      ]
    }
  })
  expect(define).toHaveBeenCalledTimes(2)
  expect(registry.models.Task).toBe(Task)
  expect(db.models.Task).toBe(Task)
})

test('分阶段与旧入口生成相同的 SDL、列和关联', () => {
  const config = taskConfig()
  const registry = registerModels({
    sequelize: open(),
    plan: compileModels(config)
  })
  const schema = buildOperationSchema({ registry })
  const old = buildGraphQLContext(open(), taskConfig(), {})
  expect(printSchema(schema)).toEqual(printSchema(old.graphQLSchema))
  for (const [name, model] of Object.entries(registry.models)) {
    const expected = old.sgContext.models[name]
    expect(Object.keys(model.associations)).toEqual(
      Object.keys(expected.associations)
    )
    expect(Object.keys(model.getAttributes())).toEqual(
      Object.keys(expected.getAttributes())
    )
    for (const [key, column] of Object.entries(model.getAttributes())) {
      const other = expected.getAttributes()[key]
      expect([String(column.type), column.field, column.allowNull]).toEqual([
        String(other.type),
        other.field,
        other.allowNull
      ])
    }
  }
})

test('同一计划重复注册和多次生成图不会重复安装插件或服务', async () => {
  const db = open()
  const calls: string[] = []
  class Tasks extends SGService {
    constructor() {
      super()
      calls.push('service')
    }
  }
  const plugin: SGPluginConfig = {
    name: 'dataEvent',
    defaultOptions() {
      calls.push('defaults')
      return { enable: true }
    },
    applyToSchema(schema) {
      calls.push('schema')
      schema.fields({ name: { type: 'String' } })
    },
    applyToModel(model) {
      calls.push('model')
      model.addHook('afterCreate', () => {
        calls.push('event')
      })
    }
  }
  const definition = new SGSchema('Task')
  const plan = compileModels({
    schemas: [definition],
    plugins: [plugin],
    services: [Tasks]
  })
  const registry = registerModels({ sequelize: db, plan })
  expect(registerModels({ sequelize: db, plan })).toBe(registry)
  expect(registry.services.Tasks.getSGContext()).toBe(registry)
  const operations = {
    queries: {
      total: {
        output: { type: 'Integer' },
        resolve: async (_a, _c, _i, sg) => {
          expect(sg.services.Tasks).toBe(registry.services.Tasks)
          return sg.models.Task.count()
        }
      }
    }
  }
  const graph = buildOperationSchema({ registry, operations })
  const second = buildOperationSchema({ registry })
  expect(second.getQueryType()!.getFields()).not.toHaveProperty('total')
  await db.sync()
  await registry.models.Task.create({ name: 'A' })
  expect(await graphql({ schema: graph, source: '{total}' })).toEqual({
    data: { total: 1 }
  })
  expect(calls).toEqual(['defaults', 'schema', 'model', 'service', 'event'])
  expect(definition.config.fields).toEqual({})
  expect(plan.config.schemas![0].config.fields).toEqual({})
  expect(() => buildModelContext(db, { schemas: [definition] })).toThrow(
    'already registered'
  )
  expect(db.models.Task).toBe(registry.models.Task)
})

test('同一计划可用于不同连接，字段、关联与生成的类型相互独立', () => {
  const config = taskConfig()
  const plan = compileModels(config)
  config.schemas![1].fields({ addedLater: { type: 'Boolean' } })
  const a = registerModels({ sequelize: open(), plan })
  const b = registerModels({ sequelize: open(), plan })
  expect(a.models.Task).not.toBe(b.models.Task)
  expect(a.models.Task.getAttributes()).not.toHaveProperty('addedLater')
  expect(a.models.Task.associations.owner.target).toBe(a.models.Owner)
  expect(b.models.Task.associations.owner.target).toBe(b.models.Owner)
  buildOperationSchema({ registry: a })
  expect(b.typeConfig('Task')?.outputType).toBeUndefined()
  buildOperationSchema({ registry: b })
  expect(a.typeConfig('Task')?.outputType).not.toBe(
    b.typeConfig('Task')?.outputType
  )
})

test('模型计划复制循环定义与符号键，保留外部对象和函数', () => {
  const key = Symbol('key')
  const db = open()
  const date = new Date('2026-01-01')
  const resolve = () => 'value'
  const field = {
    type: 'JSON',
    metadata: { column: { defaultValue: { data: [1] } } }
  }
  const definition = new SGSchema('Entry').fields({ field })
  definition.sequelize = db
  definition.config.fields.field.metadata[key] = { date, resolve }
  definition.config.fields.field.metadata['self'] =
    definition.config.fields.field.metadata
  const plan = compileModels({ schemas: [definition] })
  const result = plan.config.schemas![0] as SGSchema
  const metadata = result.config.fields.field.metadata!
  expect(result.sequelize).toBe(db)
  expect(metadata[key]).not.toBe(field.metadata[key])
  expect(metadata[key].date).toBe(date)
  expect(metadata[key].resolve).toBe(resolve)
  expect(metadata['self']).toBe(metadata)
  expect(metadata.column.defaultValue).not.toBe(
    field.metadata.column.defaultValue
  )
})

test('自定义列、别名与字段覆盖按原有优先级构建', () => {
  const registry = buildModelContext(open(), {
    types: [
      {
        name: 'Money',
        columnOptions: () => ({
          type: DataTypes.DECIMAL(10, 2),
          allowNull: true
        })
      }
    ],
    dataTypes: [
      {
        name: 'Price',
        definition: { type: 'Money' },
        columnOptions: {
          type: DataTypes.DECIMAL(10, 2),
          field: 'default_price'
        }
      },
      { name: 'State', definition: { enum: ['Waiting', 'Done'] } }
    ],
    schemas: [
      new SGSchema('Order').fields({
        amount: {
          type: 'Price',
          nullable: false,
          metadata: { column: { field: 'total' } }
        },
        state: { type: 'State' },
        labels: { type: '[String]' }
      })
    ]
  })
  const cols = registry.models.Order.getAttributes()
  expect(cols.amount.field).toBe('total')
  expect(cols.amount.allowNull).toBe(false)
  expect(String(cols.amount.type)).toMatch(/DECIMAL/)
  expect(String(cols.state.type)).toContain('VARCHAR')
  expect(String(cols.labels.type)).toBe('JSON')
})

test('旧入口在模型插件执行时即可访问 GraphQL 类型，保留原实体引用', () => {
  const schema = new SGSchema('Entry').fields({ label: { type: 'String' } })
  const inspect = jest.fn((model) =>
    String(model.getSGContext().typeConfig('Entry').outputType)
  )
  const { sgContext } = buildGraphQLContext(
    open(),
    {
      schemas: [schema],
      plugins: [
        {
          name: 'inspect',
          defaultOptions: { enable: true },
          applyToModel: inspect
        }
      ]
    },
    {}
  )
  expect(inspect.mock.results[0].value).toBe('Entry')
  expect(sgContext.schemas.Entry).toBe(schema)
  expect(sgContext.models.Entry.getSGContext()).toBe(sgContext)
})

test('编译阶段不加载 ORM、GraphQL 或 Relay，拒绝重复实体和循环别名', () => {
  const reject = () => {
    throw new Error('Unexpected runtime dependency')
  }
  for (const dep of ['sequelize', 'graphql', 'graphql-relay'])
    jest.doMock(dep, reject)
  try {
    jest.isolateModules(() => {
      const core: typeof import('../src/core') = require('../src/core')
      const entry = new core.SGSchema('Entry').fields({
        parent: { type: 'Entry' }
      })
      expect(core.compileModels([entry]).config.schemas).toHaveLength(1)
      expect(() => core.compileModels([entry, entry])).toThrow('already define')
      expect(() =>
        core.compileModels(
          [entry],
          [
            { name: 'A', definition: { type: 'B' } },
            { name: 'B', definition: { type: 'A' } }
          ]
        )
      ).toThrow('Circular data type')
    })
  } finally {
    for (const dep of ['sequelize', 'graphql', 'graphql-relay'])
      jest.dontMock(dep)
  }
})

test('注册失败清理本次创建的模型，不影响连接上已有模型', () => {
  const db = open()
  const keep = db.define('Keep', {})
  const first = new SGSchema('First').fields({ key: { type: 'String' } })
  const bad = new SGSchema('Second').fields({ value: { type: 'Unknown' } })
  expect(() => buildModelContext(db, { schemas: [first, bad] })).toThrow(
    'Unknown'
  )
  expect(db.isDefined('First')).toBe(false)
  expect(db.models.Keep).toBe(keep)
  const registry = buildModelContext(db, { schemas: [first] })
  expect(registry.models.First).toBe(db.models.First)
})

test('独立定义存储类型后按需绑定标量；无效的图配置可以重试', async () => {
  const db = open()
  const plan = compileModels(
    [new SGSchema('Article').fields({ slug: { type: 'Slug' } })],
    [{ name: 'Slug', columnOptions: { type: DataTypes.STRING(48) } }]
  )
  const plugin = {
    name: 'marker',
    defaultOptions: { enable: true },
    applyToModel: jest.fn()
  }
  const registry = registerModels({ sequelize: db, plan, plugins: [plugin] })
  const operations = {
    queries: {
      lookup: { output: { type: 'Slug' }, resolve: async () => 'item' }
    }
  }
  expect(() => buildOperationSchema({ registry, operations })).toThrow(
    'Missing GraphQL output type'
  )
  expect(registry.typeConfig('Slug')?.outputType).toBeUndefined()
  const scalarTypes = [
    { name: 'Slug', inputType: GraphQLString, outputType: GraphQLString }
  ]
  const schema = buildOperationSchema({ registry, operations, scalarTypes })
  expect(await graphql({ schema, source: '{lookup}' })).toEqual({
    data: { lookup: 'item' }
  })
  expect(String(registry.models.Article.getAttributes().slug.type)).toContain(
    '48'
  )
  expect(plugin.applyToModel).toHaveBeenCalledTimes(1)
  expect(() => registerModels({ sequelize: db, plan, plugins: [] })).toThrow(
    'Cannot change plugins'
  )
  expect(() => buildOperationSchema({ registry, scalarTypes: [] })).toThrow(
    'already bound'
  )
})

test('任务创建和事件操作复用注册好的模型、JSON 字段与 mutation hook', async () => {
  const db = open()
  const hooks: string[] = []
  const registry = buildModelContext(db, {
    schemas: [
      new SGSchema('DocumentTranslationTask', {
        tableOptions: {
          version: false,
          primaryKey: {
            type: DataTypes.UUID,
            defaultValue: DataTypes.UUIDV4,
            field: 'id'
          }
        }
      }).fields({ file: { type: 'JSON' }, status: { type: 'String' } })
    ],
    hooks: [
      {
        name: 'mutationHook',
        filter: (target) => target.type === 'mutation',
        hook: async (target, _info, next) => {
          hooks.push(target.name)
          return next()
        }
      }
    ]
  })
  await db.sync()
  const events: unknown[] = []
  const { DocumentTranslationTask: Task } = registry.models
  const schema = buildOperationSchema({
    registry,
    operations: {
      mutations: {
        createTask: {
          input: { data: { type: 'JSON', nullable: false } },
          output: {
            task: { type: 'JSON', nullable: false },
            error: { type: 'String' }
          },
          mutateAndGetPayload: async ({ data }, _ctx, _info, sg) => {
            const task = await sg.models.DocumentTranslationTask.create(data)
            return { task: task.toJSON() }
          }
        },
        sendEvent: {
          input: {
            subject: { type: 'String', nullable: false },
            data: { type: 'JSON', nullable: false }
          },
          output: {},
          mutateAndGetPayload: async (payload) => {
            events.push(payload.data)
            return {}
          }
        }
      }
    }
  })
  const file = {
    title: 'example.pdf',
    labels: ['a', null],
    metadata: { 'custom-key': false }
  }
  const created = await graphql({
    schema,
    source:
      'mutation($input:CreateTaskInput!){createTask(input:$input){task error clientMutationId}}',
    variableValues: {
      input: { clientMutationId: '1', data: { file, status: 'Waiting' } }
    }
  })
  expect(created.errors).toBeUndefined()
  const result = created.data?.createTask as {
    task: { id: string }
    clientMutationId: string
  }
  expect(result.clientMutationId).toBe('1')
  expect(typeof result.task.id).toBe('string')
  expect((await Task.findByPk(result.task.id))?.get('file')).toEqual(file)
  const payload = { taskId: result.task.id }
  const sent = await graphql({
    schema,
    source:
      'mutation($input:SendEventInput!){sendEvent(input:$input){clientMutationId}}',
    variableValues: {
      input: {
        subject: 'event.translation-task.start',
        data: payload,
        clientMutationId: '2'
      }
    }
  })
  expect(sent).toEqual({ data: { sendEvent: { clientMutationId: '2' } } })
  expect(events).toEqual([payload])
  expect(hooks).toEqual(['createTask', 'sendEvent'])
  expect(await Task.count()).toBe(1)
})
