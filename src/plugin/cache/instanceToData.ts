import { cloneDeepWith } from 'lodash'
import { SGModel } from '../../types'

// Sequelize may return dataValues itself. Copy buffers as well as nested JSON.
export function snapshot<T>(data: T): T {
  return cloneDeepWith(data, (value) =>
    Buffer.isBuffer(value) ? Buffer.from(value) : undefined
  )
}

export default function instanceToData(instance: SGModel | null) {
  return instance && snapshot(instance.get({ plain: true }))
}
