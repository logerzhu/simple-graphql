import { SGModel, SGModelCtrl } from '../../types'
import type { SGResolveInfo } from '../../protocol'
import {
  BindOrReplacements,
  FindOptions,
  Includeable,
  OrderItem,
  WhereOptions
} from 'sequelize'

function cursor(value: string | undefined, name: string) {
  if (value == null) return undefined
  if (!/^\d+(?:\.0+)?$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`Invalid ${name} cursor`)
  }
  return Number(value)
}

export default async function <M extends SGModel>(
  this: SGModelCtrl<M>,
  args: {
    pagination?: {
      after?: string
      first?: number | null
      before?: string
      last?: number
    }
    selectionInfo?: SGResolveInfo
    include?: Includeable | Includeable[]
    attributes?: Array<string>
    where?: WhereOptions
    bind?: BindOrReplacements
    order?: OrderItem[]
    subQuery?: boolean
  }
): Promise<{
  pageInfo: {
    startCursor: string | number
    endCursor: string | number
    hasPreviousPage: boolean
    hasNextPage: boolean
  }
  edges: Array<{
    node: M
    cursor: string | number
  }>
  count: number
}> {
  const dbModel = this
  const {
    pagination = {},
    selectionInfo: info,
    where = {},
    bind,
    subQuery
  } = args
  const { first, last } = pagination
  for (const size of [first, last]) {
    if (size != null && (!Number.isSafeInteger(size) || size < 0)) {
      throw new Error('first and last must be non-negative integers')
    }
  }
  const after = cursor(pagination.after, 'after') ?? 0
  // Existing clients may send an empty before cursor for the last page.
  const before =
    pagination.before === '' ? undefined : cursor(pagination.before, 'before')
  const order = [...(args.order || [])]
  if (
    !order.some(
      (item) => item === 'id' || (Array.isArray(item) && item[0] === 'id')
    )
  ) {
    order.push(['id', 'ASC'])
  }

  const option = dbModel.resolveQueryOption({
    info,
    path: 'edges.node',
    include: args.include,
    order,
    attributes: args.attributes
  })
  const selected = info?.fieldNodes?.flatMap((node) =>
    dbModel.parseSelections(info.fragments || {}, node.selectionSet?.selections)
  )
  const needRows = !selected || selected.some((s) => s.name === 'edges')
  const needCount =
    !selected ||
    last != null ||
    pagination.before != null ||
    selected.some((s) => s.name === 'count' || s.name === 'pageInfo')

  const cache = dbModel.withCache?.()
  // Even an empty bind array activates Sequelize's $placeholder scanner.
  const common = {
    include: option.include,
    where,
    ...(bind && Object.keys(bind).length ? { bind } : {})
  }
  let count = 0
  if (needCount) {
    const countOptions = { ...common, distinct: true }
    count = cache
      ? await cache.count(countOptions)
      : await dbModel.count(countOptions)
  }

  // Cursors are one-based. Slice the ordered window [start, end) in the
  // original order so that sorting of eager-loaded children stays intact.
  let start = after
  let end = needCount ? count : Infinity
  if (before != null) end = Math.min(end, Math.max(0, before - 1))
  if (first != null) end = Math.min(end, start + first)
  if (last != null) start = Math.max(start, end - last)
  if (first == null && last == null) {
    if (pagination.before != null) start = Math.max(start, end - 100)
    else if (first === undefined) end = Math.min(end, start + 100)
  }
  const limit = Math.max(0, end - start)
  let rows: M[] = []
  if (needRows && limit > 0) {
    const findOptions: FindOptions = {
      ...common,
      attributes: !info && !args.attributes ? undefined : option.attributes,
      order: option.order,
      ...(Number.isFinite(limit) ? { limit } : {}),
      offset: start,
      subQuery
    }
    rows = cache
      ? await cache.findAll(findOptions)
      : await dbModel.findAll(findOptions)
  }
  const length = needRows ? rows.length : limit
  return {
    pageInfo: {
      startCursor: start + 1,
      endCursor: start + length,
      hasPreviousPage: start > 0,
      hasNextPage: start + length < count
    },
    edges: rows.map((node, index) => ({ node, cursor: start + index + 1 })),
    count
  }
}
