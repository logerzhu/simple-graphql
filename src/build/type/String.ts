import { GraphQLString } from 'graphql'
import { builtinColumns } from '../storageTypes'
import { SGTypeConfig } from '../../index'

export default {
  name: 'String',
  inputType: GraphQLString,
  outputType: GraphQLString,
  columnOptions: builtinColumns.String
} as SGTypeConfig
