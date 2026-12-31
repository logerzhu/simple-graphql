import { Includeable, Sequelize, Transaction, Transactionable } from 'sequelize'
import { SGContext, SGModel, SGModelCtrl } from '../../types'
import { snapshot } from '../../plugin/cache/instanceToData'

// Request-only loaders retain the original result. Return independent model
// instances without re-running custom setters on values read from the DB.
export function copyResult<M extends SGModel>(
  model: SGModelCtrl<M>,
  row: M | null,
  include: Includeable | Includeable[]
): M | null {
  if (!row) return null
  // Sequelize 6 handles raw here but omits it from the get() overload.
  const rawOptions = { plain: true, raw: true }
  const values = snapshot(row.get(rawOptions))
  return model.build(values, { raw: true, isNewRecord: false, include }) as M
}

// Contexts own their cached promises/loaders. Only track whether they predate a
// write, so invalidation never keeps a request (or its results) alive.
const current = new WeakMap<SGContext, WeakSet<object>>()

export function invalidateReads(model: SGModelCtrl) {
  current.delete(model.getSGContext())
}

export function requestEntry<T extends object>(
  model: SGModelCtrl,
  entries: Record<string, T>,
  key: string,
  create: () => T
): T {
  const schema = model.getSGContext()
  let active = current.get(schema)
  if (!active) {
    active = new WeakSet()
    current.set(schema, active)
  }
  if (!active.has(entries[key])) {
    entries[key] = create()
    active.add(entries[key])
  }
  return entries[key]
}

// One invalidation per model at commit. Rolled back writes never invalidate
// shared results, and reads inside transactions always bypass both caches.
export function onModelWrite(
  model: SGModelCtrl,
  clear: () => void | Promise<void>
) {
  const scheduled = new WeakSet<Transaction>()
  const notify = (options: Transactionable) => {
    const transaction: Transaction | null =
      options.transaction === undefined
        ? (Sequelize as any)._cls?.get('transaction')
        : options.transaction
    if (!transaction) return clear()
    if (!scheduled.has(transaction)) {
      scheduled.add(transaction)
      transaction.afterCommit(clear)
    }
  }
  model.addHook('afterSave', 'cleanCache', (_, options) => notify(options))
  model.addHook('afterDestroy', 'cleanCache', (_, options) => notify(options))
  model.addHook('afterRestore', 'cleanCache', (_, options) => notify(options))
  model.addHook('afterUpsert', 'cleanCache', (_, options) => notify(options))
  model.addHook('afterBulkCreate', 'cleanCache', (_, options) =>
    notify(options)
  )
  model.addHook('afterBulkDestroy', 'cleanCache', notify)
  model.addHook('afterBulkUpdate', 'cleanCache', notify)
  model.addHook('afterBulkRestore', 'cleanCache', notify)
}
