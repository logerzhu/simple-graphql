import { toGlobalId } from 'graphql-relay'
import UserSchema from '../../demo/definition/schema/User'
import TodoSchema from '../../demo/definition/schema/Todo'
import ProfileSchema from '../../demo/definition/schema/UserProfile'
import SGExecutor from '../SGExecutor'

let executor: SGExecutor
beforeAll(async () => {
  executor = await SGExecutor.new(
    { schemas: [UserSchema, TodoSchema, ProfileSchema] },
    {}
  )
  const { User, Todo } = executor.sgContext.models
  await User.bulkCreate([
    { id: 1, userName: 'one', password: 'prefix-A' },
    { id: 2, userName: 'two', password: 'prefix-B' }
  ])
  await Todo.bulkCreate([
    {
      ownerId: 1,
      title: 'before',
      completed: false,
      dueAt: new Date('2025-01-01')
    },
    {
      ownerId: 1,
      title: 'at',
      completed: false,
      dueAt: new Date('2026-01-01')
    },
    {
      ownerId: 1,
      title: 'done',
      completed: true,
      dueAt: new Date('2025-01-01')
    },
    {
      ownerId: 2,
      title: 'other',
      completed: false,
      dueAt: new Date('2025-01-01')
    }
  ])
})
afterAll(async () => {
  await executor.sgContext.sequelize.close()
})

test('passwordLike 与已有条件合并，且计数和边一致', async () => {
  const { data, errors } = await executor.exec(`{
    users(condition:[{passwordLike:A}]){count edges{node{userName}}}
    conflict:users(condition:[{passwordLike:B,userName:{eq:"one"}}]){count}
  }`)
  expect(errors).toBeUndefined()
  expect(data?.users).toEqual({
    count: 1,
    edges: [{ node: { userName: 'one' } }]
  })
  expect(data?.conflict.count).toBe(0)
})

test('dueTodos 只返回指定用户在截止时间前未完成的任务', async () => {
  const { data, errors } = await executor.exec(
    'query($id:UserId!){dueTodos(ownerId:$id,dueBefore:"2026-01-01"){title}}',
    { id: toGlobalId('User', 1) }
  )
  expect(errors).toBeUndefined()
  expect(data?.dueTodos).toEqual([{ title: 'before' }])
})
