import type { Vector3 } from 'three';

export interface TileManifest {
  tileM: number;
  tiles: Array<[number, number]>;
}

export interface TileSource<T> {
  /** 主控台訊息用的名稱 */
  label: string;
  manifest: () => Promise<TileManifest>;
  tile: (ix: number, iz: number) => Promise<T>;
  /** 一塊資料下載完成 */
  onTile: (data: T) => void;
}

/** 相機移動超過此距離才重新檢查要下載的資料（m） */
const SCAN_M = 400;

/**
 * 分塊向量資料的下載：先讀清單，再依範圍下載各塊；相機靠近或配置建物時才需要。
 * 下載失敗時照常完成（該區沒有資料），不讓等待的系統卡住。大型建物與用地範圍共用。
 */
export class TileFeed<T> {
  private readonly tiles = new Map<string, 'loading' | 'ready'>();
  private readonly pending = new Map<string, Promise<void>>();
  private readonly scanAt = { x: Infinity, y: 0, z: 0 };
  private known: ReadonlySet<string> = new Set();
  private manifest: TileManifest | null = null;
  private start: Promise<void> | null = null;
  private failed = false;
  private disposed = false;
  /** 城市在套用畫質設定之前就開始配置，因此預設為使用 */
  active = true;

  constructor(private readonly source: TileSource<T>) {}

  get enabled(): boolean {
    return this.active && !this.failed;
  }

  get stats(): { tiles: number; loading: number } {
    return { tiles: this.tiles.size, loading: [...this.tiles.values()].filter((s) => s === 'loading').length };
  }

  private open(): Promise<void> {
    return (this.start ??= this.source
      .manifest()
      .then((m) => {
        this.manifest = m;
        this.known = new Set(m.tiles.map(([x, z]) => `${x}_${z}`));
      })
      .catch((e) => {
        this.failed = true;
        console.warn(`${this.source.label}清單下載失敗，不顯示`, e);
      }));
  }

  /** 與範圍相交、清單內的分塊 */
  private keys(x0: number, z0: number, x1: number, z1: number): Array<[string, number, number]> {
    const out: Array<[string, number, number]> = [];
    if (!this.manifest) return out;
    const t = this.manifest.tileM;
    for (let ix = Math.floor(x0 / t); ix * t < x1; ix++) for (let iz = Math.floor(z0 / t); iz * t < z1; iz++) if (this.known.has(`${ix}_${iz}`)) out.push([`${ix}_${iz}`, ix, iz]);
    return out;
  }

  private fetchTile(key: string, ix: number, iz: number): Promise<void> {
    const known = this.pending.get(key);
    if (known) return known;
    this.tiles.set(key, 'loading');
    const p = this.source
      .tile(ix, iz)
      .then((data) => {
        if (!this.disposed) this.source.onTile(data);
      })
      .catch((e) => console.warn(`${this.source.label}資料下載失敗（${key}），該區不顯示`, e))
      .finally(() => {
        this.tiles.set(key, 'ready');
      });
    this.pending.set(key, p);
    return p;
  }

  /** 下載範圍內的資料，全部完成後才返回 */
  async ensure(x0: number, z0: number, x1: number, z1: number): Promise<void> {
    if (!this.enabled) return;
    await this.open();
    await Promise.all(this.keys(x0, z0, x1, z1).map((k) => this.fetchTile(...k)));
  }

  /** 範圍內的資料是否已就緒；尚未就緒時順便開始下載 */
  ready(x0: number, z0: number, x1: number, z1: number): boolean {
    if (!this.enabled) return true;
    if (!this.manifest) {
      void this.open();
      return false;
    }
    let ok = true;
    for (const k of this.keys(x0, z0, x1, z1)) {
      if (this.tiles.get(k[0]) === 'ready') continue;
      ok = false;
      void this.fetchTile(...k);
    }
    return ok;
  }

  /** 每影格呼叫：相機移動夠遠時，下載周圍 reachM 內的資料 */
  follow(cam: Vector3, reachM: number): void {
    const s = this.scanAt;
    if (!this.enabled || (cam.x - s.x) ** 2 + (cam.y - s.y) ** 2 + (cam.z - s.z) ** 2 < SCAN_M * SCAN_M) return;
    this.ready(cam.x - reachM, cam.z - reachM, cam.x + reachM, cam.z + reachM);
    // 清單還沒下載完時，下一個影格再查一次
    if (this.manifest) Object.assign(s, { x: cam.x, y: cam.y, z: cam.z });
  }

  /** 範圍設定改變後重新檢查 */
  rescan(): void {
    this.scanAt.x = Infinity;
  }

  dispose(): void {
    this.disposed = true;
  }
}
