import { GraphQLID } from 'graphql'
import { builtinColumns } from '../storageTypes'
import { SGTypeConfig } from '../../index'

export default {
  name: 'Id',
  inputType: GraphQLID,
  outputType: GraphQLID,
  columnOptions: builtinColumns.Id
} as SGTypeConfig
