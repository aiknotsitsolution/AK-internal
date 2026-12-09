// Single source of truth for IPC channel names.
// Stored as JSON so it can be consumed unchanged by:
//   - main process (ESM):      import channels from './ipcChannels.json' with { type: 'json' }
//   - preload (CommonJS):      require('./ipcChannels.json')
//   - renderer (Vite):         import channels from './ipcChannels.json'
// Never hardcode a channel string anywhere else.
import channels from './ipcChannels.json' with { type: 'json' };

export const IPC_CHANNELS = Object.freeze(channels);
