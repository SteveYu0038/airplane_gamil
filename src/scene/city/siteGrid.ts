import { sampleTerrainHeight } from '../../sim/terrainData';

/**
 * 正方形範圍的世界資料取樣，以固定格距快取：配置房屋時同一處會問很多次。
 * 分類取最近格點、地面高度雙線性內插；第一次問到才計算。
 */
export class SiteGrid {
  private readonly n: number;
  private readonly kinds: Int8Array;
  private readonly heights: Float32Array;
  private readonly ox: number;
  private readonly oz: number;

  /** kindOf 回傳 0–126 的分類編號；範圍外一律為 0 */
  constructor(
    x: number,
    z: number,
    size: number,
    private readonly kindOf: (x: number, z: number) => number,
    private readonly gridM = 20
  ) {
    this.n = Math.ceil(size / gridM) + 3;
    this.ox = x - gridM;
    this.oz = z - gridM;
    this.kinds = new Int8Array(this.n * this.n).fill(-1);
    this.heights = new Float32Array(this.n * this.n).fill(NaN);
  }

  kindAt(x: number, z: number): number {
    const { n, gridM, ox, oz, kinds } = this;
    const j = Math.round((x - ox) / gridM);
    const i = Math.round((z - oz) / gridM);
    if (i < 0 || j < 0 || i >= n || j >= n) return 0;
    const k = i * n + j;
    if (kinds[k] < 0) kinds[k] = this.kindOf(ox + j * gridM, oz + i * gridM);
    return kinds[k];
  }

  private at(i: number, j: number): number {
    const k = i * this.n + j;
    let h = this.heights[k];
    if (h !== h) h = this.heights[k] = sampleTerrainHeight(this.ox + j * this.gridM, this.oz + i * this.gridM);
    return h;
  }

  heightAt(x: number, z: number): number {
    const u = Math.min(this.n - 1.001, Math.max(0, (x - this.ox) / this.gridM));
    const v = Math.min(this.n - 1.001, Math.max(0, (z - this.oz) / this.gridM));
    const j = Math.floor(u);
    const i = Math.floor(v);
    const a = this.at(i, j) + (this.at(i, j + 1) - this.at(i, j)) * (u - j);
    const b = this.at(i + 1, j) + (this.at(i + 1, j + 1) - this.at(i + 1, j)) * (u - j);
    return a + (b - a) * (v - i);
  }
}
