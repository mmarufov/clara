import { search } from '@clara/engine'
self.onmessage = ({ data }) => self.postMessage(search(data))
