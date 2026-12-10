import type { RowRecord, TxStatus, Version } from "./txTypes";

/** What the visibility rules need to know about a transaction. */
export type TxView = {
  readonly status: TxStatus;
  readonly commitTick: number | null;
};

export type TxTable = Readonly<Record<string, TxView>>;

/**
 * How a statement picks a version.
 * - `snapshot`: versions committed before `tick`, plus its own.
 * - `latest`: the newest committed version, plus its own (current read).
 * - `dirty`: the newest version that is not rolled back (READ UNCOMMITTED).
 */
export type ReadMode =
  | { readonly kind: "snapshot"; readonly tick: number }
  | { readonly kind: "latest" }
  | { readonly kind: "dirty" };

export const INIT_CREATOR = "init";

export function isRolledBack(creator: string, txs: TxTable): boolean {
  const status = txs[creator]?.status;
  return status === "aborted" || status === "rolledback";
}

export function isCommitted(creator: string, txs: TxTable): boolean {
  return creator === INIT_CREATOR || txs[creator]?.status === "committed";
}

export function commitTickOf(creator: string, txs: TxTable): number {
  if (creator === INIT_CREATOR) return 0;
  return txs[creator]?.commitTick ?? Number.POSITIVE_INFINITY;
}

export function isVisible(
  version: Version,
  reader: string,
  mode: ReadMode,
  txs: TxTable
): boolean {
  if (isRolledBack(version.creator, txs)) return false;
  if (version.creator === reader) return true;
  switch (mode.kind) {
    case "dirty":
      return true;
    case "latest":
      return isCommitted(version.creator, txs);
    case "snapshot":
      return (
        isCommitted(version.creator, txs) &&
        commitTickOf(version.creator, txs) < mode.tick
      );
  }
}

/** The version `reader` sees, or `null` when no version is visible. */
export function visibleVersion(
  record: RowRecord,
  reader: string,
  mode: ReadMode,
  txs: TxTable
): Version | null {
  for (let index = record.versions.length - 1; index >= 0; index--) {
    const version = record.versions[index];
    if (isVisible(version, reader, mode, txs)) return version;
  }
  return null;
}

/** Newest version that is not rolled back, committed or not. */
export function newestLiveVersion(
  record: RowRecord,
  txs: TxTable
): Version | null {
  for (let index = record.versions.length - 1; index >= 0; index--) {
    const version = record.versions[index];
    if (!isRolledBack(version.creator, txs)) return version;
  }
  return null;
}

/** Position of a version in its chain; -1 when it is not there. */
export function versionIndex(record: RowRecord, versionId: string): number {
  return record.versions.findIndex(version => version.id === versionId);
}

/** Versions newer than `versionId` made by other live transactions. */
export function newerVersionsByOthers(
  record: RowRecord,
  versionId: string | null,
  reader: string,
  txs: TxTable
): readonly Version[] {
  const start = versionId === null ? 0 : versionIndex(record, versionId) + 1;
  return record.versions
    .slice(start)
    .filter(
      version =>
        version.creator !== reader && !isRolledBack(version.creator, txs)
    );
}
