import type { Key } from "./crypto.js";

interface Space {
  slug: string;
  spaceId: string;
  key: Key | null;
}

export function attachmentUrl(slug: string, blobId: string, name?: string | null, spaceId?: string | null): string;

export function createFileTransfer(options: Space & {
  signal: AbortSignal;
  writeHeaders(): Record<string, string>;
  canEdit(): boolean;
}): {
  upload(file: Blob, id: string, progress: (fraction: number) => void, onSending: () => void): Promise<string>;
  receive(
    entry: { blobId: string; size: number },
    foreign: (Space & { proof?: string | null }) | null,
    signal: AbortSignal,
    progress: (bytes: number) => void,
  ): Promise<{ body: Blob; dispose(): Promise<void> | undefined }>;
  remove(entry: { blobId: string }): Promise<void>;
};
