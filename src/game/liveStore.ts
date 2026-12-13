// 高頻遊戲狀態的外部存放區（第二輪 B3）。
// 遙測（約 16 Hz）、自動駕駛狀態與飛行輔助提示（約 10 Hz）等由 FlightEngine 寫入這裡，
// 只有實際顯示這些資料的元件以 useSyncExternalStore 訂閱，App 根元件不再隨遙測整樹重繪。

import { useSyncExternalStore } from 'react';

export class LiveValue<T> {
  private value: T;
  private readonly listeners = new Set<() => void>();

  constructor(initial: T) {
    this.value = initial;
  }

  get = (): T => this.value;

  set(next: T): void {
    if (Object.is(next, this.value)) return;
    this.value = next;
    for (const fn of this.listeners) fn();
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** 目前訂閱數（測試用） */
  get listenerCount(): number {
    return this.listeners.size;
  }
}

/**
 * 訂閱 LiveValue。傳入 selector 時只在選出的值改變（Object.is 比較）時重繪，
 * 因此 selector 應回傳原始值或穩定參照（例如 (t) => t.onGround）。
 */
export function useLive<T>(store: LiveValue<T>): T;
export function useLive<T, S>(store: LiveValue<T>, selector: (value: T) => S): S;
export function useLive<T, S>(store: LiveValue<T>, selector?: (value: T) => S): T | S {
  const getSnapshot: () => T | S = selector ? () => selector(store.get()) : store.get;
  return useSyncExternalStore<T | S>(store.subscribe, getSnapshot, getSnapshot);
}
