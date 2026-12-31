import type {
  GraphQLResolveInfo,
  GraphQLFieldResolver,
  GraphQLInputType,
  GraphQLOutputType,
  GraphQLInterfaceType,
  FragmentDefinitionNode,
  SelectionNode
} from 'graphql'
import type {
  SGLinkedFieldConfig,
  SGMutationConfig,
  SGQueryConfig,
  SGSubscriptionConfig
} from './types'

// Restore the exact GraphQL types for the legacy root and GraphQL consumers.
declare module './protocol' {
  interface GraphQLBindings {
    info: GraphQLResolveInfo
    input: GraphQLInputType
    output: GraphQLOutputType
    fragment: FragmentDefinitionNode
    selection: SelectionNode
  }
}

export type SGResolverContext = {
  hookFieldResolve: (
    path: string,
    config: SGLinkedFieldConfig
  ) => GraphQLFieldResolver<any, any>
  hookQueryResolve: (
    path: string,
    config: SGQueryConfig
  ) => GraphQLFieldResolver<any, any>
  hookSubscriptionResolve: (
    path: string,
    config: SGSubscriptionConfig
  ) => GraphQLFieldResolver<any, any>
  hookMutationResolve: (
    path: string,
    config: SGMutationConfig
  ) => GraphQLFieldResolver<any, any>
}
export type SGInterfaceContext = {
  interface: (name: string) => GraphQLInterfaceType
  registerInterface: (name: string, interfaceType: GraphQLInterfaceType) => void
}
export * from './build'
