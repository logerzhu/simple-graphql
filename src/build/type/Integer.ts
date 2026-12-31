import { SGTypeConfig } from '../../index'
import { GraphQLInt } from 'graphql'
import { builtinColumns } from '../storageTypes'

export default {
  name: 'Integer',
  inputType: GraphQLInt,
  outputType: GraphQLInt,
  columnOptions: builtinColumns.Integer
} as SGTypeConfig
