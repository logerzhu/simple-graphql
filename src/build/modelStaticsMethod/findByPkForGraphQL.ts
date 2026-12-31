import { copyResult, requestEntry } from './requestCache'
import { FindOptions, Op } from 'sequelize'
import DataLoader from 'dataloader'
import type { SGResolveInfo } from '../../protocol'
import getFindOptionsKey from '../../plugin/cache/getFindOptionsKey'
import { SGModel, SGModelCtrl, SGResolveContext } from '../../types'

export default async function <M extends SGModel>(
  this: SGModelCtrl<M>,
  id: number | string,
  options: FindOptions,
  context: SGResolveContext,
  info: SGResolveInfo,
  path?: string
): Promise<M | null> {
  const dbModel = this
  const selection = dbModel.resolveQueryOption({
    attributes: options.attributes as string[],
    include: options.include,
    order: options.order,
    info,
    path
  })
  const query = { ...options, ...selection }
  const where = (idCondition) =>
    options.where ? { [Op.and]: [options.where, idCondition] } : idCondition

  const hash = getFindOptionsKey(dbModel, query)
  // A per-record limit, lock or transaction cannot be shared by a batch.
  if (!hash || query.limit != null || query.offset != null || query.group) {
    return dbModel.findOne({
      ...query,
      where: where({ id })
    }) as Promise<M | null>
  }

  context ??= {}
  const loaders = (context.dataloaderMap ??= {})
  const key = `${dbModel.name}.findByPk|${hash}`
  const cache = dbModel.withCache?.()
  const loader = requestEntry(
    dbModel,
    loaders,
    key,
    () =>
      new DataLoader<string | number, M | null>(async (ids) => {
        // Shared caches manage their own TTL. Only retain batches in request-only mode.
        if (cache && loaders[key] === loader) delete loaders[key]
        const condition = { ...query, where: where({ id: { [Op.in]: ids } }) }
        const rows = cache
          ? await cache.findAll(condition)
          : await dbModel.findAll(condition)
        const byId = new Map(rows.map((row) => [String(row.id), row as M]))
        return ids.map((id) => byId.get(String(id)) ?? null)
      })
  )
  const row = await loader.load(id)
  return cache ? row : copyResult(dbModel, row, query.include)
}
