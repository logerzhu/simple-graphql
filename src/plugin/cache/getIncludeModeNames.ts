import {
  CountOptions,
  FindOptions,
  Includeable,
  IncludeOptions
} from 'sequelize'

export default (options?: FindOptions | CountOptions) => {
  if (!options) {
    return []
  }
  const ins: string[] = []
  let complete = true
  const addInclude = (include?: Includeable | Includeable[]) => {
    if (Array.isArray(include)) {
      include.forEach((i) => addInclude(i))
    } else if (include) {
      const model = (include as IncludeOptions).model
      // A shorthand association cannot be reliably invalidated by model name.
      if (!model || !(include as IncludeOptions).as) {
        complete = false
        return
      }
      ins.push(model.name)
      addInclude((include as IncludeOptions).include)
    }
  }
  addInclude(options.include)
  return complete ? [...new Set(ins)].sort() : null
}
