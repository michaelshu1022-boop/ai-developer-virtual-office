import type { AdapterDiscoveryResult, AdapterType } from '../../../shared/types.js';
import type { AgentAdapter } from './types.js';
import { AntigravityAdapter, type AntigravityConfigProvider } from './antigravityAdapter.js';
import { CliAdapter } from './cliAdapter.js';
import { SimulatedAdapter } from './simulatedAdapter.js';

export class AdapterRegistry {
  private readonly adapters: Map<AdapterType, AgentAdapter>;
  private readonly antigravityAdapter: AntigravityAdapter;

  constructor(antigravityConfig?: AntigravityConfigProvider) {
    this.antigravityAdapter = new AntigravityAdapter(antigravityConfig);
    this.adapters = new Map<AdapterType, AgentAdapter>([
      ['antigravity', this.antigravityAdapter],
      ['cli', new CliAdapter()],
      ['simulated', new SimulatedAdapter()],
    ]);
  }

  public getAntigravity(): AntigravityAdapter {
    return this.antigravityAdapter;
  }

  public get(type: AdapterType): AgentAdapter {
    const adapter = this.adapters.get(type);
    if (!adapter) {
      throw new Error(`Unknown adapter type: ${type}`);
    }
    return adapter;
  }

  public async discoverAll(): Promise<AdapterDiscoveryResult[]> {
    const results = await Promise.all([
      this.get('antigravity').discover(),
      this.get('cli').discover(),
      this.get('simulated').discover(),
    ]);
    return results;
  }

  public async stopAllForTask(taskId: string): Promise<boolean> {
    let stopped = false;
    for (const adapter of this.adapters.values()) {
      if (await adapter.pauseOrStopTask(taskId)) {
        stopped = true;
      }
    }
    return stopped;
  }
}
