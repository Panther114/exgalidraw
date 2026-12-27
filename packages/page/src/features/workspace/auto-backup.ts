import { getFontConfig } from "excali-shared";
import { getCollections, getDrawings, getSetting, setSetting, updateSetting } from "../editor/utils/indexdb";
import { KeyForLibraryItems } from "../editor/utils/local";
import { backupName, createBackup } from "./workspace-files";

/** File System Access API, available in Chromium browsers and the desktop app. */
type Folder = FileSystemDirectoryHandle & {
  queryPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
};
declare global {
  interface Window { showDirectoryPicker?: (options?: { id?: string; mode?: "readwrite" }) => Promise<FileSystemDirectoryHandle> }
}

export type BackupPlan = {
  folder: FileSystemDirectoryHandle;
  hours: number;
  /** Number of backup files to keep. 0 keeps all. */
  keep: number;
  /** Backups written to this folder by this plan, oldest first. No other file is ever removed. */
  files?: string[];
  /** Time of the last check that left a current backup in the folder. */
  last?: number;
  /** Describes the workspace at the last backup, to skip identical files. */
  state?: string;
};
export type BackupResult = "saved" | "unchanged" | "not due" | "no permission" | "off" | "busy";

const PLAN_KEY = "backup-plan";
const HOUR = 3_600_000;
export const supportsFolderBackups = () => typeof window.showDirectoryPicker === "function";
export const getBackupPlan = () => getSetting<BackupPlan>(PLAN_KEY);
export const turnOffBackups = () => setSetting(PLAN_KEY, undefined);
/** Changes the plan unless backups were turned off meanwhile. */
export const changeBackupPlan = (change: Partial<BackupPlan>) =>
  updateSetting<BackupPlan>(PLAN_KEY, (plan) => plan && { ...plan, ...change });

export async function chooseBackupFolder() {
  const folder = await window.showDirectoryPicker!({ id: "exgalidraw-backups", mode: "readwrite" });
  const plan: BackupPlan = { hours: 24, keep: 10, ...await getBackupPlan(), folder, files: [], last: undefined, state: undefined };
  await setSetting(PLAN_KEY, plan);
  return plan;
}

/** The oldest backups beyond the limit. */
export const expiredBackups = (files: string[], keep: number) => keep ? files.slice(0, -keep) : [];

const missing = (error: unknown) => error instanceof DOMException && error.name === "NotFoundError";

/** A name that no file in the folder has, so that no other backup is replaced. */
async function freeName(folder: FileSystemDirectoryHandle) {
  const name = backupName();
  for (let count = 1; ; count++) {
    const candidate = count === 1 ? name : name.replace(".zip", `-${count}.zip`);
    try { await folder.getFileHandle(candidate); }
    catch (error) {
      if (missing(error)) return candidate;
      throw error;
    }
  }
}

const digest = async (data: BufferSource) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
  (byte) => byte.toString(16).padStart(2, "0")).join("");

async function workspaceState() {
  const [boards, collections, fonts] = await Promise.all([getDrawings(), getCollections(), getFontConfig()]);
  const custom = await Promise.all([fonts?.handwriting, fonts?.normal, fonts?.code].map(async (font) =>
    font?.type === "custom" ? [font.family, await digest(font.data as Uint8Array<ArrayBuffer>)] : null));
  const text = JSON.stringify([
    boards.map(({ id, updatedAt, name, pinned, collectionIds, order }) => [id, updatedAt, name, pinned, collectionIds, order]),
    collections, localStorage.getItem(KeyForLibraryItems), custom,
  ]);
  return digest(new TextEncoder().encode(text));
}

/**
 * Writes a backup into the chosen folder if one is due. `now` skips the
 * schedule, and may ask for access to the folder, which needs a user action.
 */
export async function runBackup(now = false): Promise<BackupResult> {
  const work = async (): Promise<BackupResult> => {
    // Read inside the lock: another window may just have finished a backup.
    const plan = await getBackupPlan();
    if (!plan) return "off";
    if (!now && plan.last && Date.now() - plan.last < plan.hours * HOUR) return "not due";
    const folder = plan.folder as Folder;
    let permission = await folder.queryPermission({ mode: "readwrite" });
    if (permission !== "granted" && now) permission = await folder.requestPermission({ mode: "readwrite" });
    if (permission !== "granted") return "no permission";
    const state = await workspaceState();
    if (!now && state === plan.state) {
      await changeBackupPlan({ last: Date.now() });
      return "unchanged";
    }
    const blob = await createBackup();
    const name = await freeName(folder);
    const file = await folder.getFileHandle(name, { create: true });
    const writer = await file.createWritable();
    await writer.write(blob);
    await writer.close();
    // Another window may have changed or turned off the plan while the file was written.
    const latest = await getBackupPlan();
    if (!latest || !(await latest.folder.isSameEntry(folder))) return "saved";
    const files = [...latest.files ?? [], name];
    const expired = expiredBackups(files, latest.keep);
    for (const old of expired) {
      await folder.removeEntry(old).catch((error) => { if (!missing(error)) throw error; });
    }
    await changeBackupPlan({ last: Date.now(), state, files: files.slice(expired.length) });
    return "saved";
  };
  if (!navigator.locks) return work();
  return navigator.locks.request("exgalidraw-backup", { ifAvailable: true }, (lock) => lock ? work() : "busy");
}
