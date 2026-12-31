import type { SGResolveInfo } from '../../protocol'
import { SGModel, SGModelCtrl } from '../../types'
import { Selection } from './parseSelections'

export default function <M extends SGModel>(
  this: SGModelCtrl<M>,
  args: { info?: SGResolveInfo; path: string }
): boolean {
  const dbModel = this

  const { info, path } = args

  if (!info) {
    return false
  }

  const fragments = info.fragments || {}

  let selections: Array<Selection> = []

  ;(info.fieldNodes || []).forEach((node) => {
    selections = [
      ...new Set([
        ...selections,
        ...dbModel.parseSelections(fragments, node.selectionSet?.selections)
      ])
    ]
  })

  path.split('.').forEach((p) => {
    selections = selections
      .filter((s) => s.name === p)
      .flatMap((t) => t.selections || [])
  })

  return selections.length > 0
}
