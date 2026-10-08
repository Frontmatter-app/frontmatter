import type { ObjectSearchResult } from '../../types';

export type PickerScope = 'file' | 'folder' | 'workspace';

/** What committing a highlighted result does. */
export type PickerAction = 'ref' | 'exec';

export interface ReferencePickerState {
  active: boolean;
  loading: boolean;
  query: string;
  from: number;
  to: number;
  items: ObjectSearchResult[];
  selectedIndex: number;
  /** Why the last search failed, so an error is not mistaken for no results. */
  error: string | null;
}
