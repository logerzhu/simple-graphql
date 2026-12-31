import { cloneData } from '../../utils/clone'
import { SGModel } from '../../types'

// Sequelize may return dataValues itself. Copy buffers as well as nested JSON.
export function snapshot<T>(data: T): T {
  return cloneData(data)
}

export default function instanceToData(instance: SGModel | null) {
  return instance && snapshot(instance.get({ plain: true }))
}
