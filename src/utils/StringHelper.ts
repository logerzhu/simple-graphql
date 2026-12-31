import * as relay from 'graphql-relay'
import names from './names'

export default {
  ...names,
  fromGlobalId: (str: string): { type: string; id: string } => {
    try {
      return relay.fromGlobalId(str)
    } catch (e) {
      return { type: '', id: '' }
    }
  }
}
