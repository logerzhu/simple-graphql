import { builtinColumns } from '../storageTypes'
import GraphQLScalarTypes from './graphql'
import { SGTypeConfig } from '../../index'

export default {
  name: 'JSON',
  inputType: GraphQLScalarTypes.Json,
  outputType: GraphQLScalarTypes.Json,
  columnOptions: builtinColumns.JSON
} as SGTypeConfig
