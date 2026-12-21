import { Catalog, type Recording, type Request, type Start } from "./gravity"

type Message =
  | { kind: "catalog"; rows: Recording[]; total: number }
  | { kind: "history"; starts: Start[] }
  | { kind: "view"; request: Request; revision: number }

const catalog = new Catalog()
let history: Start[] = []
let ready = false
self.onmessage = ({ data }: MessageEvent<Message>) => {
  switch (data.kind) {
    case "catalog": {
      const offset = catalog.append(data.rows)
      if (offset < data.total) self.postMessage({ kind: "more", offset })
      else {
        catalog.history(history, Date.now() / 1000)
        ready = true
        catalog.finish()
        self.postMessage({ kind: "ready" })
      }
      break
    }
    case "history":
      history = data.starts
      if (ready) {
        catalog.history(history, Date.now() / 1000)
        self.postMessage({ kind: "changed" })
      }
      break
    case "view":
      if (ready)
        self.postMessage({
          kind: "scene",
          revision: data.revision,
          scene: catalog.view(data.request),
        })
  }
}
