import { copyResult, requestEntry } from './requestCache'
import { FindOptions } from 'sequelize'
import type { SGResolveInfo } from '../../protocol'
import getFindOptionsKey from '../../plugin/cache/getFindOptionsKey'
import { SGModel, SGModelCtrl } from '../../types'

export default async function <M extends SGModel>(
  this: SGModelCtrl<M>,
  options: FindOptions,
  context: any,
  info: SGResolveInfo,
  path?: string
): Promise<M | null> {
  const selection = this.resolveQueryOption({
    attributes: options.attributes as string[],
    include: options.include,
    order: options.order,
    info,
    path
  })
  const query = { ...options, ...selection }
  const hash = getFindOptionsKey(this, query)
  if (!hash) return this.findOne(query) as Promise<M | null>
  context ??= {}

  const pending = (context._SGLoaders ??= {})
  const key = `${this.name}.findOne|${hash}`
  const cache = this.withCache?.()
  const result = requestEntry<Promise<M | null>>(this, pending, key, () => {
    const read = cache ? cache.findOne(query) : this.findOne(query)
    return read as Promise<M | null>
  })
  try {
    const row = await result
    if (cache && pending[key] === result) delete pending[key]
    return cache ? row : copyResult(this, row, query.include)
  } catch (error) {
    if (pending[key] === result) delete pending[key]
    throw error
  }
}
