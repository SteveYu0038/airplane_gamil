// 有型別的遊戲事件匯流排：聲音、操作回饋、教學、塔台等系統只訂閱事件，彼此不直接相依。

/** 事件必須以 `type` 欄位區分種類 */
export interface TypedEvent {
  readonly type: string;
}

type Handler<E> = (event: E) => void;

export class EventBus<E extends TypedEvent> {
  private readonly handlers = new Map<E['type'], Set<Handler<E>>>();
  private readonly anyHandlers = new Set<Handler<E>>();

  /** 訂閱單一種事件；回傳取消訂閱函式 */
  public on<T extends E['type']>(type: T, handler: Handler<Extract<E, { type: T }>>): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    const h = handler as Handler<E>;
    set.add(h);
    return () => {
      set.delete(h);
    };
  }

  /** 訂閱全部事件（除錯、記錄用）；回傳取消訂閱函式 */
  public onAny(handler: Handler<E>): () => void {
    this.anyHandlers.add(handler);
    return () => {
      this.anyHandlers.delete(handler);
    };
  }

  /** 發送事件；單一處理函式拋出例外不影響其他訂閱者與遊戲迴圈 */
  public emit(event: E): void {
    const set = this.handlers.get(event.type);
    if (set) {
      for (const h of [...set]) this.safeCall(h, event);
    }
    for (const h of [...this.anyHandlers]) this.safeCall(h, event);
  }

  /** 清除所有訂閱 */
  public clear(): void {
    this.handlers.clear();
    this.anyHandlers.clear();
  }

  private safeCall(handler: Handler<E>, event: E): void {
    try {
      handler(event);
    } catch (err) {
      console.warn(`[事件] 處理「${event.type}」時發生例外`, err);
    }
  }
}
