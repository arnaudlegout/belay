// Analyse du code Python : Pyright, le moteur libre sur lequel repose IntelliSense dans VS Code (version basedpyright).
// Ce worker lui fournit les fichiers des librairies, lus dans les paquets que Belay télécharge déjà pour Python.
const SOURCE = /\.pyi?$|\/py\.typed$/

/** Lit les sources Python d'un paquet .whl (un zip). */
async function sources(url) {
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer())
  const view = new DataView(bytes.buffer)
  let end = bytes.length - 22
  while (end > 0 && view.getUint32(end, true) !== 0x06054b50) end--
  const entries = []
  for (let i = 0, at = view.getUint32(end + 16, true); i < view.getUint16(end + 10, true); i++) {
    const [name, extra, comment] = [28, 30, 32].map(o => view.getUint16(at + o, true))
    entries.push({name: new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name)), method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), start: view.getUint32(at + 42, true)})
    at += 46 + name + extra + comment
  }
  const wanted = entries.filter(({name}) => SOURCE.test(name) && !name.includes('/tests/'))
  return Object.fromEntries(await Promise.all(wanted.map(async ({name, method, size, start}) => {
    const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true)
    const data = new Blob([bytes.subarray(from, from + size)])
    return ['/libs/' + name, await new Response(method ? data.stream().pipeThrough(new DecompressionStream('deflate-raw')) : data).text()]
  })))
}

addEventListener('message', async ({data}) => {
  const say = message => dispatchEvent(new MessageEvent('message', {data: message}))
  const libraries = await Promise.all(data.wheels.map(url => sources(url).catch(e => (console.info('analyse : paquet absent', url, e), {}))))
  importScripts(data.pyright)
  say({type: 'browser/boot', mode: 'foreground'})
  const settings = {extraPaths: ['/libs'], typeCheckingMode: 'off', pythonVersion: data.python}
  say({jsonrpc: '2.0', id: 0, method: 'initialize', params: {
    processId: null, rootUri: 'file:///src/', workspaceFolders: [{uri: 'file:///src/', name: 'src'}],
    initializationOptions: {files: Object.assign({'/src/pyrightconfig.json': JSON.stringify(settings), '/src/__belay__.py': ''}, ...libraries)},
    capabilities: {
      workspace: {configuration: true, workspaceFolders: true},
      textDocument: {
        completion: {contextSupport: true, completionItem: {documentationFormat: ['plaintext'], resolveSupport: {properties: ['documentation', 'detail']}}},
        signatureHelp: {signatureInformation: {documentationFormat: ['plaintext'], parameterInformation: {labelOffsetSupport: true}, activeParameterSupport: true}}
      }
    }
  }})
}, {once: true})
