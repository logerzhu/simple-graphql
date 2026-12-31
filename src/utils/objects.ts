export function isPlainObject(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype === null) return true
  const constructor = Object.getOwnPropertyDescriptor(
    prototype,
    'constructor'
  )?.value
  return (
    typeof constructor === 'function' &&
    Function.prototype.toString.call(constructor) ===
      Function.prototype.toString.call(Object)
  )
}

export function mapValues<T, U>(
  values: Record<string, T>,
  map: (value: T, key: string) => U
): Record<string, U> {
  return Object.fromEntries(
    Object.entries(values ?? {}).map(([key, value]) => [key, map(value, key)])
  )
}
