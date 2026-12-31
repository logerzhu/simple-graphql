import { ExecutionResult, graphql, GraphQLSchema } from 'graphql'
import {
  SGBuildConfig,
  buildGraphQLContext,
  SGBuildOptions,
  SGContext
} from '../src'
import cls from 'cls-hooked'
import Sequelize from 'sequelize'

const namespace = cls.createNamespace('db-transaction-nsp')

Sequelize.Sequelize.useCLS(namespace)

const getDbConfig = () => {
  return {
    schema: 'test',
    user: 'user',
    password: 'pass',
    options: {
      host: 'localhost',
      dialect: 'sqlite',
      pool: {
        max: 5,
        min: 0,
        idle: 10000
      },
      // SQLite only
      storage: ':memory:',
      logging: (s: string) => {}
    }
  }
}

const sequelizeInstance = function (dbConfig) {
  return new Sequelize.Sequelize(
    dbConfig.schema,
    dbConfig.user,
    dbConfig.password,
    dbConfig.options
  )
}

class SGExecutor {
  static new: (
    config: SGBuildConfig,
    options: SGBuildOptions
  ) => Promise<SGExecutor>

  graphQLSchema: GraphQLSchema
  sgContext: SGContext

  constructor(options: { graphQLSchema: GraphQLSchema; sgContext: SGContext }) {
    this.graphQLSchema = options.graphQLSchema
    this.sgContext = options.sgContext
  }

  async exec(
    query: string,
    variables: Record<string, any> = {}
  ): Promise<ExecutionResult<Record<string, any>>> {
    return graphql({
      schema: this.graphQLSchema,
      source: query,
      rootValue: {},
      contextValue: {},
      variableValues: variables
    })
  }
}

SGExecutor.new = async function (config, options) {
  const sequelize = sequelizeInstance(getDbConfig())
  const result = buildGraphQLContext(sequelize, config, options)
  await sequelize.sync({
    force: true
  })
  return new SGExecutor(result)
}

export default SGExecutor
