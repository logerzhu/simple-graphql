import {
  GraphQLFieldConfigMap,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLSchema,
  GraphQLSchemaConfig
} from 'graphql'
import type {
  SGInterfaceContext,
  SGResolverContext,
  SGTypeContext,
  SGTypeConfig
} from '..'
import { registration, SGModelRegistry } from './models'
import type { OperationSchemaOptions } from './index'
import buildResolverContext from './buildResolverContext'
import buildInterfaceContext from './buildInterfaceContext'
import buildFieldTypeContext from './buildFieldTypeContext'
import buildRootQueries from './buildRootQueries'
import buildRootMutations from './buildRootMutations'
import buildRootSubscription from './buildRootSubscription'

type GraphQLContext = SGResolverContext & SGInterfaceContext & SGTypeContext
const contexts = new WeakMap<
  SGModelRegistry,
  { context: GraphQLContext; scalarTypes: SGTypeConfig[] }
>()

export function prepareGraphQL(
  registry: SGModelRegistry,
  scalarTypes?: SGTypeConfig[]
): GraphQLContext {
  const existing = contexts.get(registry)
  if (existing) {
    if (
      scalarTypes &&
      (scalarTypes.length !== existing.scalarTypes.length ||
        scalarTypes.some((t, i) => t !== existing.scalarTypes[i]))
    ) {
      throw new Error('GraphQL types are already bound to this model registry.')
    }
    return existing.context
  }
  const { config, storage } = registry[registration]
  const context: GraphQLContext = {
    ...buildResolverContext(config.hooks || [], registry),
    ...buildInterfaceContext(registry),
    typeConfig: storage.typeConfig
  }
  const bindings = (scalarTypes || []).map((type) => ({
    ...storage.typeConfig(type.name),
    ...type,
    columnOptions: storage.typeConfig(type.name)?.columnOptions
  }))
  const fields = buildFieldTypeContext(
    [...(config.types || []), ...bindings],
    config.dataTypes || [],
    config.schemas || [],
    context,
    storage
  )
  context.typeConfig = fields.typeConfig
  registry.typeConfig = fields.typeConfig
  contexts.set(registry, { context, scalarTypes: scalarTypes?.slice() || [] })
  return context
}

export function buildOperationSchema({
  registry,
  operations,
  scalarTypes
}: OperationSchemaOptions): GraphQLSchema {
  const existing = contexts.has(registry)
  const previous = registry.typeConfig
  try {
    return buildRoots(
      registry,
      prepareGraphQL(registry, scalarTypes),
      operations
    )
  } catch (error) {
    // A missing GraphQL binding must not poison a working model registry.
    if (!existing) {
      contexts.delete(registry)
      registry.typeConfig = previous
    }
    throw error
  }
}

function buildRoots(
  registry: SGModelRegistry,
  context: GraphQLContext,
  operations: OperationSchemaOptions['operations']
) {
  const { config, options: buildOptions } = registry[registration]
  const rootQueries = buildRootQueries(
    [
      ...(config.schemas || []).map((schema) => schema.config.queries),
      config.queries || {},
      operations?.queries || {}
    ],
    context,
    buildOptions.nodeQueryConfig
  )

  const payloadFields: GraphQLFieldConfigMap<any, any> = {}
  const rootQueryObject = new GraphQLObjectType({
    name: 'RootQuery',
    fields: () => rootQueries
  })
  const schemaConfig: GraphQLSchemaConfig = { query: rootQueryObject }
  if (Object.keys(rootQueries).length > 0) {
    payloadFields.relay = {
      description:
        'Hack to workaround https://github.com/facebook/relay/issues/112 re-exposing the root query object',
      type: new GraphQLNonNull(rootQueryObject),
      resolve: () => {
        return {}
      }
    }
  }

  const rootMutations = buildRootMutations(
    [
      ...(config.schemas || []).map((schema) => schema.config.mutations),
      config.mutations || {},
      operations?.mutations || {}
    ],
    payloadFields,
    context
  )
  if (Object.keys(rootMutations).length > 0) {
    schemaConfig.mutation = new GraphQLObjectType({
      name: 'RootMutation',
      fields: () => rootMutations
    })
  }

  const rootSubscriptions = buildRootSubscription(
    [
      ...(config.schemas || []).map((schema) => schema.config.subscriptions),
      config.subscriptions || {},
      operations?.subscriptions || {}
    ],
    context
  )
  if (Object.keys(rootSubscriptions).length > 0) {
    schemaConfig.subscription = new GraphQLObjectType({
      name: 'RootSubscription',
      fields: () => rootSubscriptions
    })
  }

  return new GraphQLSchema(schemaConfig)
}
