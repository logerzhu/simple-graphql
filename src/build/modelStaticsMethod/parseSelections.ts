import type { SGFragmentNode, SGSelectionNode } from '../../protocol'

export type Selection = {
  namedType?: string
  name: string
  selections?: Array<Selection>
}

export default function parseSelections(
  fragments: { [key: string]: SGFragmentNode },
  selections?: ReadonlyArray<SGSelectionNode>,
  base?: { namedType: string }
) {
  const result: Array<Selection> = []
  if (selections) {
    selections.forEach((selection) => {
      if (selection.kind === 'Field') {
        const selectionSet = selection.selectionSet
        result.push({
          ...(base || {}),
          name: selection.name.value,
          selections:
            selectionSet && parseSelections(fragments, selectionSet.selections)
        })
      } else if (selection.kind === 'FragmentSpread') {
        const fragment = fragments[selection.name.value]
        parseSelections(
          fragments,
          fragment.selectionSet && fragment.selectionSet.selections
        ).forEach((r) => result.push(r))
      } else if (selection.kind === 'InlineFragment') {
        const typeName = selection.typeCondition?.name.value
        result.push(
          ...parseSelections(
            fragments,
            selection.selectionSet.selections,
            typeName ? { namedType: typeName } : base
          )
        )
      }
    })
  }
  return result
}
