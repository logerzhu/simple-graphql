// The model entry point must also type-check without the optional GraphQL
// peers. The GraphQL entry augments this map with its installed version's AST.
export interface GraphQLBindings {}
type Binding<K extends string, Fallback> = K extends keyof GraphQLBindings
  ? GraphQLBindings[K]
  : Fallback

type SelectionSet = { readonly selections: readonly SGSelectionNode[] }
export type SGSelectionNode = Binding<
  'selection',
  | { kind: 'Field'; name: { value: string }; selectionSet?: SelectionSet }
  | { kind: 'FragmentSpread'; name: { value: string } }
  | {
      kind: 'InlineFragment'
      typeCondition?: { name: { value: string } }
      selectionSet: SelectionSet
    }
>
export type SGFragmentNode = Binding<'fragment', { selectionSet: SelectionSet }>
export type SGResolveInfo = Binding<
  'info',
  {
    fieldName: string
    fieldNodes: readonly { selectionSet?: SelectionSet }[]
    fragments: Record<string, SGFragmentNode>
  }
>
export type SGInputType = Binding<'input', unknown>
export type SGOutputType = Binding<'output', unknown>
