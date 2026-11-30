const { contextBridge, ipcRenderer } = require('electron');

const commandListeners = new Set();

ipcRenderer.on('agent:run-event', (_event, payload) => {
  for (const fn of commandListeners) {
    try { fn(payload); } catch { /* ignore */ }
  }
});

contextBridge.exposeInMainWorld('codeAPI', {
  isDesktop: true,
  platform: process.platform,
  pickWorkspace: () => ipcRenderer.invoke('agent:pick-workspace'),
  getWorkspace: () => ipcRenderer.invoke('agent:get-workspace'),
  listFiles: (dir, depth) => ipcRenderer.invoke('agent:list', { dir, depth }),
  readFile: (file) => ipcRenderer.invoke('agent:read', { path: file }),
  writeFile: (file, content) => ipcRenderer.invoke('agent:write', { path: file, content }),
  runCommand: (command, cwd, id) => ipcRenderer.invoke('agent:run', { command, cwd, id }),
  killCommand: (id) => ipcRenderer.invoke('agent:kill', { id }),
  onCommandEvent: (cb) => {
    if (typeof cb !== 'function') return () => {};
    commandListeners.add(cb);
    return () => commandListeners.delete(cb);
  },
});
