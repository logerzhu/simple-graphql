import { builtinColumns } from '../storageTypes'
import GraphQLScalarTypes from './graphql'
import { SGTypeConfig } from '../../index'

export default {
  name: 'Date',
  inputType: GraphQLScalarTypes.Date,
  outputType: GraphQLScalarTypes.Date,
  columnOptions: builtinColumns.Date
} as SGTypeConfig
