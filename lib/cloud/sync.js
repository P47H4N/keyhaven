// One sync round against any storage provider (Google Drive, a local folder, …).
//
// A provider has:
//   read()            → { file, rev } | null   (null = no sync file yet)
//   write(file, rev)  → new rev; throws CLOUD_CONFLICT when the file changed since `rev`
//                       (another computer wrote it in between).
// `merge(remoteFile | null)` merges the remote file into the local vault and returns
// { file, localChanged } — `file` is what to write back (null = nothing to write).
//
// On a conflict the round starts over (read, merge, write) a few times, so two computers
// saving at the same moment end up merged instead of one overwriting the other.

export const SYNC_ATTEMPTS = 4;

export async function syncWith(provider, merge, { attempts = SYNC_ATTEMPTS } = {}) {
  for (let attempt = 1; ; attempt++) {
    const remote = await provider.read();
    const r = (await merge(remote ? remote.file : null)) || {};
    try {
      const rev = r.file ? await provider.write(r.file, remote?.rev || null) : remote?.rev || null;
      return { ...r, rev, localChanged: !!r.localChanged, attempts: attempt };
    } catch (e) {
      if (e?.code === 'CLOUD_CONFLICT' && attempt < attempts) continue;
      throw e;
    }
  }
}
