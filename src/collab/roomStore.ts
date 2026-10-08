/**
 * What each open document's room has granted.
 *
 * Kept in a store rather than returned from the hook that joins the room,
 * because the two places that need it are nowhere near that hook: the editor,
 * which must stop accepting typing the server is going to drop, and the title
 * bar, which has to say why. Threading it through the component tree would mean
 * every layer in between knowing about collaboration.
 *
 * Access can change while a document is open — a grant renewed at a lower level
 * once verification catches up with a claim — so this is a live value, not
 * something read once at join time.
 */
import { create } from 'zustand';
import type { RoomAccess, RoomVerification } from './roomGrant';

export interface RoomMembership {
  roomId: string;
  access: RoomAccess;
  verification: RoomVerification;
  /** Whether this peer is the one the server expects to commit the room. */
  isFlusher?: boolean;
  /**
   * Whether nobody connected can commit at all.
   *
   * Worth surfacing rather than keeping to the commit machinery: a room full of
   * people with read access is one where everybody's writing is accumulating
   * with no way to reach the repository, and the only thing that fixes it is a
   * person noticing.
   */
  noWriter?: boolean;
}

export interface FlushState {
  isFlusher: boolean;
  noWriter: boolean;
}

interface RoomStore {
  rooms: Record<string, RoomMembership>;
  join: (documentId: string, membership: RoomMembership) => void;
  setAccess: (documentId: string, access: RoomAccess) => void;
  setFlushState: (documentId: string, state: FlushState) => void;
  leave: (documentId: string) => void;
}

export const useRoomStore = create<RoomStore>((set) => ({
  rooms: {},

  join: (documentId, membership) =>
    set((state) => ({ rooms: { ...state.rooms, [documentId]: membership } })),

  setAccess: (documentId, access) =>
    set((state) => {
      const existing = state.rooms[documentId];
      if (!existing || existing.access === access) return state;
      return { rooms: { ...state.rooms, [documentId]: { ...existing, access } } };
    }),

  setFlushState: (documentId, flush) =>
    set((state) => {
      const existing = state.rooms[documentId];
      // Arrives on the socket, which can outpace the join being recorded.
      // Nothing to attach it to yet, and the server re-announces on the next
      // change of membership.
      if (!existing) return state;
      if (existing.isFlusher === flush.isFlusher && existing.noWriter === flush.noWriter) {
        return state;
      }
      return {
        rooms: {
          ...state.rooms,
          [documentId]: { ...existing, isFlusher: flush.isFlusher, noWriter: flush.noWriter },
        },
      };
    }),

  leave: (documentId) =>
    set((state) => {
      if (!(documentId in state.rooms)) return state;
      const rooms = { ...state.rooms };
      delete rooms[documentId];
      return { rooms };
    }),
}));

/**
 * Whether the room forbids writing to this document.
 *
 * False when there is no room at all, which is the common case and must not be
 * mistaken for "no permission": a document with nobody else in it is fully
 * editable, and always has been.
 */
export function isRoomReadOnly(documentId: string | null | undefined): boolean {
  if (!documentId) return false;
  return useRoomStore.getState().rooms[documentId]?.access === 'read';
}
