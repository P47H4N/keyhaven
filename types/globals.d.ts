// Browser APIs and globals that TypeScript's DOM lib does not describe yet.

interface FileSystemHandlePermissionDescriptor { mode?: 'read' | 'readwrite' }
interface FilePickerAcceptType { description?: string; accept: Record<string, string[]> }
interface FilePickerOptions { types?: FilePickerAcceptType[]; suggestedName?: string; excludeAcceptAllOption?: boolean; id?: string; startIn?: unknown }

interface Window {
  showOpenFilePicker?(options?: FilePickerOptions & { multiple?: boolean }): Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?(options?: FilePickerOptions): Promise<FileSystemFileHandle>;
  showDirectoryPicker?(options?: { id?: string; mode?: 'read' | 'readwrite' }): Promise<FileSystemDirectoryHandle>;
  __secureVaultLoaded?: boolean;
  __secureVaultPasskeyRelay?: boolean;
}

interface FileSystemHandle {
  queryPermission?(d?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
  requestPermission?(d?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
}

/** Set by lib/vendor/hash-wasm-argon2.umd.min.js. */
declare var hashwasm: {
  argon2id(o: {
    password: string | Uint8Array; salt: Uint8Array; iterations: number; memorySize: number;
    parallelism: number; hashLength: number; outputType: 'binary';
  }): Promise<Uint8Array>;
};
