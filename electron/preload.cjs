const { contextBridge, ipcRenderer, webUtils } = require('electron')

const invoke = (channel) => (payload) => ipcRenderer.invoke('tabsnap:' + channel, payload)
const listen = (channel) => (callback) => {
  const listener = (_event, payload) => callback(payload)
  ipcRenderer.on('tabsnap:' + channel, listener)
  return () => ipcRenderer.removeListener('tabsnap:' + channel, listener)
}

contextBridge.exposeInMainWorld('tabSnap', {
  pick: invoke('pick'),
  drop: (file) => invoke('drop')(webUtils.getPathForFile(file)),
  demo: invoke('demo'),
  proxy: invoke('proxy'),
  step: invoke('step'),
  capture: invoke('capture'),
  recrop: invoke('recrop'),
  original: invoke('original'),
  discard: invoke('discard'),
  retain: invoke('retain'),
  analyze: invoke('analyze'),
  detect: invoke('detect'),
  scorePreview: invoke('scorePreview'),
  region: invoke('region'),
  duplicate: invoke('duplicate'),
  imageCrop: invoke('imageCrop'),
  enhance: invoke('enhance'),
  applyEnhancement: invoke('applyEnhancement'),
  reset: invoke('reset'),
  job: invoke('job'),
  prepare: invoke('prepare'),
  exportPdf: invoke('export'),
  projects: invoke('projects'),
  openProject: invoke('openProject'),
  saveProject: invoke('saveProject'),
  deleteProject: invoke('deleteProject'),
  relink: invoke('relink'),
  system: invoke('system'),
  cache: invoke('cache'),
  licenses: invoke('licenses'),
  window: invoke('window'),
  language: invoke('language'),
  onProgress: listen('progress'),
  onAction: listen('action'),
})
