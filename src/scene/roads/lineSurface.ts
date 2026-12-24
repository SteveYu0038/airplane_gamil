import { deckProfile, lineDistances } from './bridgeMesh';
import type { BenchPlanner } from './roadBench';
import type { LineSurface } from './trafficPlan';
import { KIND_STYLE, type RoadLine } from './roadTiles';

/** 一條線在畫面上的路面：橋面、坡地路基或地形；車流、列車與電車線共用 */
export function lineSurface(ln: RoadLine, surface: (x: number, z: number) => number, bench?: BenchPlanner, skipAt?: (x: number, z: number) => boolean): LineSurface {
  const wide = KIND_STYLE[ln.kind].widthM;
  const skip = ln.airfield ? undefined : skipAt;
  if (ln.bridge) {
    const deck = deckProfile(ln, surface, lineDistances(ln.pts));
    return { height: (s, x, z) => Math.max(deck(s), surface(x, z)), width: () => wide, hidden: (_, x, z) => skip?.(x, z) ?? false };
  }
  const base = bench?.of(ln);
  return {
    height: (s, x, z) => (base ? base.edge(s, surface(x, z)) : surface(x, z)),
    width: (s) => base?.width(s) ?? wide,
    hidden: (s, x, z) => (base?.inTunnel(s) ?? false) || (skip?.(x, z) ?? false),
  };
}
