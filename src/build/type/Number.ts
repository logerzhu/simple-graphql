import { SGTypeConfig } from '../../index'
import { GraphQLFloat } from 'graphql'
import { builtinColumns } from '../storageTypes'

export default {
  name: 'Number',
  inputType: GraphQLFloat,
  outputType: GraphQLFloat,
  columnOptions: builtinColumns.Number
} as SGTypeConfig
