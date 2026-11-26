// 全局应用状态: 轻量发布订阅 + IndexedDB 持久化
import type {
  ExteriorCondition, LightingScheme, Luminaire, MaterialDef, Photometry, Tunnel,
} from '../core/types.js';
import {
  seedConditions, seedLuminaires, seedMaterials, seedPhotometries, seedSchemes, seedTunnel, uid,
} from '../core/seed.js';
import { idbCount, idbDelete, idbGetAll, idbPut, idbPutAll, STORES, type StoreName } from './idb.js';

export interface AppState {
  tunnels: Tunnel[];
  materials: MaterialDef[];
  photometries: Photometry[];
  luminaires: Luminaire[];
  conditions: ExteriorCondition[];
  schemes: LightingScheme[];
  selectedTunnelId: string;
  selectedSchemeId: string;
  compareSchemeIds: string[];
  conditionId: string;
  webgpuAvailable: boolean;
  computeBackend: 'gpu' | 'cpu';
}

type Listener = (s: AppState) => void;

class Store {
  state: AppState = {
    tunnels: [],
    materials: [],
    photometries: [],
    luminaires: [],
    conditions: [],
    schemes: [],
    selectedTunnelId: '',
    selectedSchemeId: '',
    compareSchemeIds: [],
    conditionId: 'cond-sun-noon',
    webgpuAvailable: false,
    computeBackend: 'cpu',
  };

  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.state);
  }

  patch(p: Partial<AppState>): void {
    this.state = { ...this.state, ...p };
    this.emit();
  }

  async init(webgpuAvailable: boolean): Promise<void> {
    const matCount = await idbCount('materials');
    if (matCount === 0) {
      await this.seedAll();
    }
    const [tunnels, materials, photometries, luminaires, conditions, schemes] = await Promise.all(
      STORES.map((s) => idbGetAll<Record<string, unknown>>(s)),
    ) as unknown as [Tunnel[], MaterialDef[], Photometry[], Luminaire[], ExteriorCondition[], LightingScheme[]];
    const tunnel = tunnels[0] ?? seedTunnel();
    const scheme = schemes[0];
    this.patch({
      tunnels,
      materials,
      photometries,
      luminaires,
      conditions,
      schemes,
      selectedTunnelId: tunnel.id,
      selectedSchemeId: scheme?.id ?? '',
      compareSchemeIds: schemes.slice(0, 2).map((s) => s.id),
      conditionId: conditions[0]?.id ?? 'cond-sun-noon',
      webgpuAvailable,
      computeBackend: webgpuAvailable ? 'gpu' : 'cpu',
    });
  }

  private async seedAll(): Promise<void> {
    await Promise.all([
      idbPutAll('materials', seedMaterials()),
      idbPutAll('photometries', seedPhotometries()),
      idbPutAll('luminaires', seedLuminaires()),
      idbPutAll('conditions', seedConditions()),
      idbPut('tunnels', seedTunnel()),
      idbPutAll('schemes', seedSchemes()),
    ]);
  }

  async save<K extends StoreName>(
    store: K,
    value: K extends 'tunnels' ? Tunnel
      : K extends 'materials' ? MaterialDef
      : K extends 'photometries' ? Photometry
      : K extends 'luminaires' ? Luminaire
      : K extends 'conditions' ? ExteriorCondition
      : LightingScheme,
  ): Promise<void> {
    await idbPut(store, value as unknown as { id: string });
    const key = store as keyof Pick<AppState, 'tunnels' | 'materials' | 'photometries' | 'luminaires' | 'conditions' | 'schemes'>;
    const list = [...this.state[key] as Array<{ id: string }>];
    const i = list.findIndex((x) => x.id === value.id);
    if (i >= 0) list[i] = value as never;
    else list.push(value as never);
    this.patch({ [key]: list } as Partial<AppState>);
  }

  async remove(store: StoreName, id: string): Promise<void> {
    await idbDelete(store, id);
    const key = store as keyof AppState;
    const list = (this.state[key] as Array<{ id: string }>).filter((x) => x.id !== id);
    this.patch({ [key]: list } as Partial<AppState>);
  }

  async resetSeed(): Promise<void> {
    for (const s of STORES) {
      const all = await idbGetAll<{ id: string }>(s);
      for (const v of all) await idbDelete(s, v.id);
    }
    await this.seedAll();
    await this.init(this.state.webgpuAvailable);
  }

  newId(prefix: string): string {
    return uid(prefix);
  }
}

export const store = new Store();
