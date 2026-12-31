import { types } from 'node:util'
import { isPlainObject } from './objects'

// Copy enumerable properties (including symbol keys) and preserve cycles and
// shared references. The caller may retain opaque objects, such as ORM handles.
export function cloneData<T>(
  input: T,
  preserve?: (value: object) => boolean
): T {
  const copies = new WeakMap<object, any>()

  function clone(value: any): any {
    if (value === null || typeof value !== 'object' || preserve?.(value)) {
      return value
    }
    if (copies.has(value)) return copies.get(value)

    if (Buffer.isBuffer(value)) return Buffer.from(value)

    if (Array.isArray(value)) {
      const result = new Array(value.length)
      copies.set(value, result)
      for (let index = 0; index < value.length; index++) {
        result[index] = clone(value[index])
      }
      return result
    }

    let result: any
    if (types.isDate(value)) {
      result = new Date(value.getTime())
    } else if (types.isRegExp(value)) {
      result = new RegExp(value.source, value.flags)
      result.lastIndex = value.lastIndex
    } else if (types.isMap(value)) {
      result = new Map()
      copies.set(value, result)
      for (const [key, entry] of value) result.set(key, clone(entry))
    } else if (types.isSet(value)) {
      result = new Set()
      copies.set(value, result)
      for (const entry of value) result.add(clone(entry))
    } else if (types.isAnyArrayBuffer(value)) {
      result = value.slice(0)
    } else if (types.isDataView(value)) {
      result = new DataView(
        clone(value.buffer),
        value.byteOffset,
        value.byteLength
      )
    } else if (types.isTypedArray(value)) {
      const Constructor = value.constructor as any
      result = new Constructor(
        clone(value.buffer),
        value.byteOffset,
        value.length
      )
    } else if (types.isBoxedPrimitive(value)) {
      result = Object(value.valueOf())
    } else if (
      isPlainObject(value) ||
      Object.prototype.toString.call(value) === '[object Object]' ||
      types.isArgumentsObject(value)
    ) {
      result = Object.create(Object.getPrototypeOf(value) || Object.prototype)
    } else {
      return value
    }

    copies.set(value, result)
    for (const key of Reflect.ownKeys(value)) {
      if (!Object.prototype.propertyIsEnumerable.call(value, key)) continue
      if (Object.getOwnPropertyDescriptor(result, key)?.configurable === false)
        continue
      Object.defineProperty(result, key, {
        value: clone(value[key]),
        enumerable: true,
        configurable: true,
        writable: true
      })
    }
    return result
  }

  return clone(input)
}
