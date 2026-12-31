import { createHash } from 'crypto'
import { isPlainObject } from '../../utils/objects'
import { CountOptions, FindOptions, Model, Sequelize } from 'sequelize'

// Opaque expressions, custom callbacks and transactions must not share results.
export function bypassCache(options: FindOptions | CountOptions = {}) {
  if (('lock' in options && options.lock) || ('raw' in options && options.raw))
    return true
  return options.transaction === undefined
    ? Boolean((Sequelize as any)._cls?.get('transaction'))
    : options.transaction != null
}

const unsupported = Symbol('unsupported')

// JSON.stringify alone omits Sequelize's symbol operators and model classes.
// Keep key order: it can be significant for ordering and positional bindings.
function encode(value: any, seen: Set<object>): unknown {
  if (value === undefined) return ['undefined']
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return value
  if (typeof value === 'number')
    return Number.isFinite(value) ? value : ['number', String(value)]
  if (typeof value === 'bigint') return ['bigint', String(value)]
  if (typeof value === 'symbol' && Symbol.keyFor(value) != null) {
    return ['symbol', Symbol.keyFor(value)]
  }
  if (
    typeof value === 'function' &&
    value.prototype instanceof Model &&
    !value.scoped
  ) {
    return ['model', value.name, value.getTableName()]
  }
  if (value instanceof Date) return ['date', value.toISOString()]
  if (Buffer.isBuffer(value)) return ['buffer', value.toString('base64')]
  if (seen.has(value) || (!Array.isArray(value) && !isPlainObject(value))) {
    throw unsupported
  }
  seen.add(value)
  const result = Array.isArray(value)
    ? ['array', value.map((item) => encode(item, seen))]
    : [
        'object',
        Reflect.ownKeys(value).map((key) => [
          encode(key, seen),
          encode(value[key], seen)
        ])
      ]
  seen.delete(value)
  return result
}

export default function getFindOptionsKey(
  dbModel: typeof Model,
  options: FindOptions | CountOptions = {}
) {
  if (bypassCache(options)) return null
  try {
    const data = encode([dbModel.getTableName(), options], new Set())
    return (
      'v2:' + createHash('sha256').update(JSON.stringify(data)).digest('hex')
    )
  } catch (err) {
    if (err === unsupported) return null
    throw err
  }
}
