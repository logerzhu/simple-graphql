import type { Sequelize } from 'sequelize'
import type { GraphQLSchema } from 'graphql'
import type {
  SGBuildConfig,
  SGBuildOptions,
  SGContext,
  SGTypeConfig
} from '../types'
import { initializeModels, SGModelRegistry } from './models'

export interface OperationSchemaOptions {
  registry: SGModelRegistry
  /** GraphQL bindings for storage-only types, supplied on first use. */
  scalarTypes?: SGTypeConfig[]
  operations?: Pick<SGBuildConfig, 'queries' | 'mutations' | 'subscriptions'>
}

// Keep the package root usable by model-only CommonJS consumers too.
function graphqlBuilder(): typeof import('./operationSchema') {
  return require('./operationSchema')
}

/** Bind GraphQL operations to existing models, services and hooks. */
export function buildOperationSchema(
  options: OperationSchemaOptions
): GraphQLSchema {
  return graphqlBuilder().buildOperationSchema(options)
}

export function buildGraphQLContext(
  sequelize: Sequelize,
  config: SGBuildConfig,
  buildOptions: SGBuildOptions = {}
): { graphQLSchema: GraphQLSchema; sgContext: SGContext } {
  const builder = graphqlBuilder()
  const registry = initializeModels(
    sequelize,
    { config, options: buildOptions },
    builder.prepareGraphQL
  )
  return {
    sgContext: registry,
    graphQLSchema: builder.buildOperationSchema({ registry })
  }
}
