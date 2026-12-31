import { builtinColumns } from '../storageTypes'
import { GraphQLBoolean } from 'graphql'
import { SGTypeConfig } from '../../index'

export default {
  name: 'Boolean',
  inputType: GraphQLBoolean,
  outputType: GraphQLBoolean,
  columnOptions: builtinColumns.Boolean
} as SGTypeConfig
