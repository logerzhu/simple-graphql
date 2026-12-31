import express from 'express'
import { createYoga } from 'graphql-yoga'

import schema from './schema'
import sequelize from './sequelize'
import initData from './data'

import { WebSocketServer } from 'ws'
import { useServer } from 'graphql-ws/use/ws'

async function startServer() {
  await sequelize.sync({
    force: true,
    logging: console.log
  })
  await initData(sequelize)

  const app = express()
  const yoga = createYoga({ schema, graphqlEndpoint: '/graphql', cors: false })
  app.use(yoga.graphqlEndpoint, yoga)

  console.log('GraphQL Server is now running on http://localhost:4000/graphql')
  const server = app.listen(4000)

  const graphqlWS = new WebSocketServer({ noServer: true })

  // delegate upgrade requests to relevant destinations
  server.on('upgrade', (request, socket, head) => {
    const pathname = request.url?.split('?', 1)[0]

    if (pathname === '/graphql-ws') {
      return graphqlWS.handleUpgrade(request, socket, head, (client) => {
        graphqlWS.emit('connection', client, request)
      })
    }

    return socket.destroy()
  })

  useServer(
    {
      schema,
      context: async function (ctx, id, payload) {
        console.log('-----', ctx, id, payload)
        return {} //self.buildExecContext(ctx.)
      }
    },
    graphqlWS
  )

  console.log(
    'GraphQL Ws Server is now running on ws://localhost:4000/graphql-ws'
  )
}

startServer().then(
  () => null,
  (err) => console.log('Init GraphQL Server Fail', err)
)
