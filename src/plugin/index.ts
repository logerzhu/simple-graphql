import type { SGPluginConfig } from '../types'
import addMutationPlugin from './addMutationPlugin'
import bulkAddMutationPlugin from './bulkAddMutationPlugin'
import cachePlugin from './cachePlugin'
import deleteMutationPlugin from './deleteMutationPlugin'
import genHasManyLinkPlugin from './genHasManyLinkPlugin'
import genHasOneLinkPlugin from './genHasOneLinkPlugin'
import pluralQueryPlugin from './pluralQueryPlugin'
import saveMutationPlugin from './saveMutationPlugin'
import singularQueryPlugin from './singularQueryPlugin'
import timestampPlugin from './timestampPlugin'
import updateMutationPlugin from './updateMutationPlugin'
import versionPlugin from './versionPlugin'

export * as addMutationPlugin from './addMutationPlugin'
export * as bulkAddMutationPlugin from './bulkAddMutationPlugin'
export * as cachePlugin from './cachePlugin'
export * as deleteMutationPlugin from './deleteMutationPlugin'
export * as genHasManyLinkPlugin from './genHasManyLinkPlugin'
export * as genHasOneLinkPlugin from './genHasOneLinkPlugin'
export * as pluralQueryPlugin from './pluralQueryPlugin'
export * as saveMutationPlugin from './saveMutationPlugin'
export * as singularQueryPlugin from './singularQueryPlugin'
export * as timestampPlugin from './timestampPlugin'
export * as updateMutationPlugin from './updateMutationPlugin'
export * as versionPlugin from './versionPlugin'
export * from './cache'

const plugins: SGPluginConfig[] = [
  addMutationPlugin,
  bulkAddMutationPlugin,
  cachePlugin,
  deleteMutationPlugin,
  genHasManyLinkPlugin,
  genHasOneLinkPlugin,
  pluralQueryPlugin,
  saveMutationPlugin,
  singularQueryPlugin,
  timestampPlugin,
  updateMutationPlugin,
  versionPlugin
]

export default plugins
