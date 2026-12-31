import {SGService} from '../../../src'

declare module '../../../src/index' {
  interface SGServiceMap {
    DemoService: DemoService
  }
}

export default class DemoService extends SGService {
  gWeather = '晴天'

  getServiceKeys() {
    const sgContext = this.getSGContext()
    return Object.keys(sgContext.services)
  }
}
