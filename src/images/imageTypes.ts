export interface ImageContext {
  docDir?: string;
  documentId: string;
  uid?: string;
}

export interface ImageResult {
  /** Content digest, when the image went through ingest. */
  digest?: string;
  url: string;
  localPath?: string;
  isExternal: boolean;
  /**
   * Whether the bytes reached the other people in the room.
   *
   * Reported rather than thrown: none of its values mean the image was lost.
   * `no-room` is the single-player case, and even `failed` leaves the file on
   * disk and in the next commit — what it costs is co-authors seeing it now.
   */
  delivery?: import('../collab/roomBlobs').BlobDelivery;
}

export interface UploadState {
  queue: { id: string; name: string; size: number; progress: number }[];
  active: boolean;
}
