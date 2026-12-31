import { DataTypes } from 'sequelize'
import { toGlobalId } from 'graphql-relay'
import { SGSchema } from '../../src'
import SGExecutor from '../SGExecutor'

describe('字段注册和关联兼容性', () => {
  let executor: SGExecutor
  beforeAll(async () => {
    const owner = new SGSchema('Owner', {
      tableOptions: { paranoid: true, version: true }
    }).fields({ name: { type: 'String', nullable: false } })
    const note = new SGSchema('Note', {
      tableOptions: { underscored: true },
      plugin: { singularQuery: { enable: true }, addMutation: { enable: true } }
    })
      .fields({
        owner: {
          type: 'Owner',
          metadata: { column: { field: 'responsible_user' } }
        },
        bodyText: { type: 'String' },
        enabled: {
          type: 'Boolean',
          metadata: { column: { defaultValue: false } }
        }
      })
      .links({
        ownerName: {
          output: { type: 'String' },
          dependentFields: ['owner.name'],
          resolve: async (root) => root.owner.name
        }
      })
    const extra = new SGSchema('Extra', {
      tableOptions: {
        primaryKey: {
          field: 'extra_key',
          type: DataTypes.STRING,
          autoIncrement: false,
          defaultValue: 'a'
        },
        version: 'revision',
        createdAt: 'started',
        updatedAt: false
      }
    }).fields({ title: { type: 'String' } })
    executor = await SGExecutor.new({ schemas: [owner, note, extra] }, {})
    await executor.sgContext.models.Owner.create({ name: 'owner' })
  })
  afterAll(async () => {
    await executor.sgContext.sequelize.close()
  })

  test('自动生成的主键、时间戳、软删除列和版本号保持原有定义', async () => {
    const { Owner, Extra, Note } = executor.sgContext.models
    expect(Owner.getAttributes()).toMatchObject({
      id: { primaryKey: true, autoIncrement: true },
      createdAt: { allowNull: false },
      updatedAt: { allowNull: false },
      deletedAt: { field: 'deletedAt' },
      version: { defaultValue: 0, allowNull: false }
    })
    expect(Extra.getAttributes()).toMatchObject({
      id: { field: 'extra_key', primaryKey: true, defaultValue: 'a' },
      revision: { allowNull: false, defaultValue: 0 },
      started: { allowNull: false }
    })
    expect(Note.getAttributes()).toMatchObject({
      bodyText: { field: 'body_text' },
      ownerId: { field: 'responsible_user' },
      enabled: { defaultValue: false }
    })
    const row = await Extra.create({ title: 'compatibility' })
    expect(row.get('id')).toBe('a')
    expect(row.get('revision')).toBe(0)
  })

  test('映射的外键支持通过 GraphQL 写入，再按关联字段查询', async () => {
    const result = await executor.exec(
      `mutation($id:OwnerId!){
      addNote(input:{clientMutationId:"1",ownerId:$id,bodyText:"test"}){
        addedNoteEdge{node{id enabled}}
      }
    }`,
      { id: toGlobalId('Owner', 1) }
    )
    expect(result.errors).toBeUndefined()
    expect(result.data?.addNote.addedNoteEdge.node.enabled).toBe(false)
    const read = await executor.exec(
      '{ note(bodyText:"test"){ owner{name} ownerName } }'
    )
    expect(read.errors).toBeUndefined()
    expect(read.data?.note).toEqual({
      owner: { name: 'owner' },
      ownerName: 'owner'
    })
  })

  test('带点路径、Id 后缀和类型名解析不会截断字段名', () => {
    const { models, typeConfig } = executor.sgContext
    const attrs = models.Note.parseAttributes({
      attributes: [],
      selections: [{ name: 'ownerId' }, { name: 'ownerName' }]
    })
    expect(attrs.attributes).toContain('ownerId')
    expect(attrs.additionSelections).toContainEqual({
      name: 'owner',
      selections: [{ name: 'name' }]
    })
    const query = models.Note.resolveQueryOption({ attributes: ['owner.name'] })
    expect(query.include).toContainEqual(
      expect.objectContaining({
        as: 'owner',
        attributes: expect.arrayContaining(['name'])
      })
    )
    expect(String(typeConfig('NodeInterface')?.outputType)).toBe('Node')
    expect(String(typeConfig('[Owner]')?.outputType)).toBe('[Owner]')
    expect(String(typeConfig('_Union_Owner')?.outputType)).toBe('_Union_Owner')
  })
})
