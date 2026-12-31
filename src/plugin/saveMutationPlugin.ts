import {
  SGHookOptionsMap,
  SGInputFieldConfig,
  SGInputFieldConfigMap,
  SGPluginConfig,
  SGPluginOptions
} from '../types'
import StringHelper from '../utils/names'

type SaveMutationOptions = SGPluginOptions & {
  name?: string
  hookOptions?: SGHookOptionsMap
}

declare module '../types' {
  export interface SGPluginOptionsMap {
    saveMutation?: SaveMutationOptions
  }
}

export default {
  name: 'saveMutation',
  defaultOptions: {
    enable: false
  },
  priority: 0,
  description: 'Gen `save mutation` for Schema',
  applyToSchema: function (schema, options, schemas) {
    const name = 'save' + StringHelper.toInitialUpperCase(schema.name)
    const savedName = 'saved' + StringHelper.toInitialUpperCase(schema.name)

    const inputFields: SGInputFieldConfigMap = {}
    const isModelType = (fieldOptions: SGInputFieldConfig) =>
      fieldOptions.type && schemas[fieldOptions.type] != null

    Object.entries(schema.config.fields).forEach(([key, value]) => {
      if (isModelType(value)) {
        if (!key.endsWith('Id')) {
          key = key + 'Id'
        }
      }
      if (
        value.metadata?.graphql?.hidden !== true &&
        value.metadata?.graphql?.initializable !== false &&
        value.metadata?.graphql?.updatable !== false
      ) {
        inputFields[key] = {
          ...value,
          nullable: false,
          metadata: { description: value.metadata?.description }
        }
      }
    })

    const { enable, ...config } = options

    schema.mutations({
      [config.name || name]: {
        hookOptions: config.hookOptions,
        input: inputFields,
        output: {
          [savedName]: { type: schema.name }
        },
        mutateAndGetPayload: async function (args, context, info, sgContext) {
          const dbModel = sgContext.models[schema.name]
          const attrs = {}

          Object.entries(schema.config.fields).forEach(([key, value]) => {
            if (isModelType(value)) {
              if (!key.endsWith('Id')) {
                key = key + 'Id'
              }
              if (args[key] !== undefined) {
                attrs[key] = args[key]
              }
            } else if (args[key] !== undefined) {
              attrs[key] = args[key]
            }
          })

          await dbModel.upsert(attrs)
          return {
            [savedName]: dbModel.findOne({ where: attrs })
          }
        }
      }
    })
  }
} as SGPluginConfig<SaveMutationOptions>
