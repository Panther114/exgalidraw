import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { getBoardSizes, type DrawingMetadata } from "../editor/utils/indexdb";
import {
  changeBackupPlan, chooseBackupFolder, getBackupPlan, runBackup, supportsFolderBackups, turnOffBackups, type BackupPlan,
} from "./auto-backup";
import { WorkspaceDialog } from "./dialog";
import { exportBackup } from "./workspace-files";

const LOW_SPACE = 200 * 1024 * 1024;
export type StorageStatus = { usage: number; quota: number; low: boolean; persistent: boolean };

export const isLowSpace = (usage: number, quota: number) => quota > 0 && (quota - usage < LOW_SPACE || usage / quota > .85);

export async function storageStatus(): Promise<StorageStatus | undefined> {
  if (!navigator.storage?.estimate) return;
  const [{ usage = 0, quota = 0 }, persistent] = await Promise.all([navigator.storage.estimate(), navigator.storage.persisted?.() ?? false]);
  return { usage, quota, persistent, low: isLowSpace(usage, quota) };
}

export function formatBytes(bytes: number) {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) { bytes /= 1024; unit++; }
  return `${unit && bytes < 10 ? bytes.toFixed(1) : Math.round(bytes)} ${units[unit]}`;
}

const INTERVALS = [[1, "Every hour"], [24, "Every day"], [168, "Every week"]] as const;
const KEEP = [[5, "Last 5"], [10, "Last 10"], [30, "Last 30"], [0, "All"]] as const;
const time = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
const message = (error: unknown) => error instanceof Error ? error.message : "The operation failed.";

export function StorageDialog({ boards, flush, close }: {
  boards: DrawingMetadata[]; flush: () => Promise<boolean>; close: () => void;
}) {
  const [status, setStatus] = useState<StorageStatus>();
  const [sizes, setSizes] = useState<Map<string, number>>();
  const [plan, setPlan] = useState<BackupPlan>();
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    setStatus(await storageStatus());
    setPlan(await getBackupPlan());
  }, []);
  useEffect(() => {
    refresh().catch((error) => toast.error(message(error)));
    getBoardSizes().then(setSizes).catch((error) => toast.error(message(error)));
  }, [refresh]);
  const work = async (action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); await refresh(); }
    catch (error) { if (!(error instanceof DOMException && error.name === "AbortError")) toast.error(message(error)); }
    finally { setBusy(false); }
  };
  const save = async () => {
    if (!(await flush())) throw new Error("The open board could not be saved. Resolve this before creating a backup.");
    const result = await runBackup(true);
    if (result === "saved") toast.success("Backup saved.");
    else if (result === "no permission") throw new Error("The browser did not allow access to the backup folder.");
    else if (result === "busy") toast.info("Another window is creating a backup.");
  };
  const change = (next: Partial<BackupPlan>) => work(() => changeBackupPlan(next));
  const largest = sizes && boards.map((board) => ({ board, size: sizes.get(board.id) ?? 0 }))
    .sort((a, b) => b.size - a.size).slice(0, 5);

  return <WorkspaceDialog title="Storage and backups" close={close}>
    <div className="workspace-form">
      <h3>Browser storage</h3>
      {status ? <>
        <div className="storage-bar" role="meter" aria-label="Storage used" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(status.usage / Math.max(status.quota, 1) * 100)} data-low={status.low}>
          <span style={{ width: `${Math.min(100, Math.max(.5, status.usage / Math.max(status.quota, 1) * 100))}%` }} />
        </div>
        <p>{formatBytes(status.usage)} of {formatBytes(status.quota)} used.{status.low
          ? " Space is low. Export a backup, then delete boards that are no longer needed." : ""}</p>
        {status.persistent
          ? <p>Protected: the browser does not remove the boards to free disk space.</p>
          : <div className="storage-row"><p>Not protected: the browser may remove the boards if the disk runs out of space.</p>
              <button type="button" className="workspace-button" disabled={busy} onClick={() => void work(async () => {
                if (!(await navigator.storage.persist?.())) {
                  toast.info("The browser declined for now. Installing the app or using it more often usually changes this.");
                }
              })}>Protect</button></div>}
      </> : <p>This browser does not report its storage use.</p>}
      {!!largest?.length && <table className="storage-table">
        <caption>Largest boards</caption>
        <tbody>{largest.map(({ board, size }) => <tr key={board.id}><th scope="row">{board.name}</th><td>{formatBytes(size)}</td></tr>)}</tbody>
      </table>}

      <h3>Backups</h3>
      <p>A backup is a ZIP file with all boards, collections, shapes and custom fonts. It is opened like any other file.</p>
      {plan ? <>
        <div className="storage-row"><span>Folder</span><strong>{plan.folder.name}</strong></div>
        <label className="storage-row"><span>Schedule</span>
          <select value={plan.hours} disabled={busy} onChange={(event) => void change({ hours: Number(event.target.value) })}>
            {INTERVALS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        <label className="storage-row"><span>Files to keep</span>
          <select value={plan.keep} disabled={busy} onChange={(event) => void change({ keep: Number(event.target.value) })}>
            {KEEP.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        <p>{plan.last ? `Last backup: ${time.format(plan.last)}. ` : "No backup yet. "}
          Backups run while Exgalidraw is open. Unchanged workspaces are skipped.</p>
      </> : !supportsFolderBackups() && <p>Automatic backups to a folder need Chrome, Edge or the desktop app.</p>}
      <div className="workspace-dialog-actions">
        <button type="button" className="workspace-button" disabled={busy} onClick={() => void work(async () => {
          if (!(await flush())) throw new Error("The open board could not be saved. Resolve this before creating a backup.");
          await exportBackup();
        })}>Download backup</button>
        {plan && <button type="button" className="workspace-button" disabled={busy}
          onClick={() => void work(turnOffBackups)}>Turn off</button>}
        {supportsFolderBackups() && <button type="button" className={`workspace-button${plan ? "" : " workspace-primary"}`} disabled={busy}
          onClick={() => void work(async () => { setPlan(await chooseBackupFolder()); await save(); })}>
          {plan ? "Change folder" : "Back up to a folder automatically"}</button>}
        {plan && <button type="button" className="workspace-button workspace-primary" disabled={busy} onClick={() => void work(save)}>Back up now</button>}
      </div>
    </div>
  </WorkspaceDialog>;
}
