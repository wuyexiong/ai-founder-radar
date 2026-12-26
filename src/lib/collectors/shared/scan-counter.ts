let scannedRawCandidates = 0;

export function resetScannedCandidatesCount(): void {
  scannedRawCandidates = 0;
}

export function getScannedCandidatesCount(): number {
  return scannedRawCandidates;
}

export function addScannedCountFromExternal(n: number): void {
  if (n > 0) scannedRawCandidates += n;
}

export function addScannedCount(n: number): void {
  if (n > 0) scannedRawCandidates += n;
}
