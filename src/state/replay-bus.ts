// 跨页面回放请求总线（最优线页/学员页/对比页 -> 回放页）
export type ReplayRequest =
  | { kind: 'optimal'; trackId: string; vehicleId: string }
  | { kind: 'lap'; lapId: string }
  | { kind: 'practice'; trackId: string; vehicleId: string; studentId: string };

let current: ReplayRequest | null = null;

export function setReplayRequest(req: ReplayRequest): void {
  current = req;
}
export function takeReplayRequest(): ReplayRequest | null {
  const r = current;
  current = null;
  return r;
}
