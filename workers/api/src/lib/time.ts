export const nowIso = (): string => new Date().toISOString();
export const addSecondsIso = (sec: number): string =>
  new Date(Date.now() + sec * 1000).toISOString();
