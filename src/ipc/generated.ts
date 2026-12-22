// GENERATED FILE — DO NOT EDIT.
// Produced by scripts/generate-ipc.mjs from the #[tauri::command] definitions
// in src-tauri/src. Run `npm run ipc:gen` after changing a command.
//
// 130 commands registered in main.rs.
//
// `unknown` means the Rust type is not a serialisable struct this generator
// could resolve; narrow it with a cast at the call site.

export interface AnnotationRecord {
  id: string;
  document_id: string;
  start_pos: string;
  end_pos: string;
  selected_text: string;
  note: string;
  author_id: string;
  resolved: boolean;
  created_at: string;
  replies?: string | null;
}

export interface AssetDirEntry {
  name: string;
  is_file: boolean;
  is_dir: boolean;
  size: number;
  mtime_ms: number;
}

export interface CloneResult {
  path: string;
  success: boolean;
  error?: string | null;
}

export interface ContextMenuItemDef {
  id: string;
  label: string;
  enabled?: boolean | null;
  checked?: boolean | null;
  is_separator?: boolean | null;
  accelerator?: string | null;
  subitems?: unknown[] | null;
}

export interface DailyMetricsRow {
  uid: string;
  date: string;
  edits: number;
  writing_time_seconds: number;
  hourly_buckets: string;
  focus_sessions_total: number;
  focus_sessions_avg_min: number;
  avg_wpm: number;
  peak_wpm: number;
  wpm_sample_count: number;
  words_written: number;
  issues_resolved: number;
}

export interface DeviceCodeGrant {
  userCode: string;
  verificationUri: string;
  deviceCode: string;
  expiresIn: number;
  interval: number;
}

export interface DocumentMeta {
  id: string;
  title: string;
  content: string;
  stage: string;
  file_path?: string | null;
  focus_mode: boolean;
  created_at: string;
  updated_at: string;
  word_count: number;
  excerpt?: string | null;
  file_created_at?: string | null;
}

export interface DraftNodeRecord {
  id: string;
  document_id: string;
  level: number;
  title: string;
  notes: string;
}

export interface ExportResult {
  path?: string | null;
  success: boolean;
  error?: string | null;
}

export interface FileNode {
  name: string;
  path: string;
  is_dir: boolean;
  children?: unknown[] | null;
}

export interface FocusSessionMeta {
  id: string;
  document_id: string;
  words_written: number;
  started_at: string;
  ended_at?: string | null;
}

export interface ForgeHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface GitBranch {
  name: string;
  current: boolean;
}

export interface GitCommit {
  hash: string;
  shortHash: string;
  message: string;
  author: string;
  date: string;
}

export interface GitStatus {
  branch: string;
  ahead: number;
  behind: number;
  dirty: boolean;
  entries: GitStatusEntry[];
}

export interface GitStatusEntry {
  path: string;
  staged: boolean;
  status: string;
}

export interface GrammarLint {
  start: number;
  end: number;
  message: string;
  kind: string;
  severity: string;
  suggestions: string[];
}

export interface LocalModelInfo {
  id: string;
  name: string;
  description: string;
  languages: string;
  filename: string;
  sizeBytes: number;
  ramMb: number;
  recommended: boolean;
  downloaded: boolean;
  downloadedBytes: number;
  path?: string | null;
  downloading: boolean;
  runtimeAvailable: boolean;
}

export interface ObjectSearchResult {
  uuid: string;
  name: string;
  object_type: string;
  document_path: string;
  start_line: number;
  ref_id: string;
  language?: string | null;
}

export interface PendingImport {
  path: string;
  name: string;
  content: string;
}

export interface ReferenceResult {
  id: string;
  document_path: string;
  line: number;
  col: number;
  marker_text: string;
}

export interface RenameResult {
  updated_count: number;
}

export interface SaveAsResult {
  path: string;
  success: boolean;
}

export interface SnapshotMeta {
  id: string;
  document_id: string;
  created_at: string;
  label?: string | null;
  word_count?: number | null;
  author?: string | null;
}

export interface SpellCheckResult {
  available: boolean;
  misspelled: boolean;
  suggestions: string[];
}

export interface SuccessResponse {
  success: boolean;
}

export interface TokenSet {
  accessToken: string;
  refreshToken?: string | null;
  expiresIn?: number | null;
}

export interface WorkspaceMeta {
  path: string;
  is_valid: boolean;
}

export interface WorkspaceReference {
  id: string;
  document_path: string;
  line: number;
  col: number;
  object_uuid?: string | null;
  output_uuid?: string | null;
  marker_text: string;
  created_at: string;
  updated_at: string;
}

/** Arguments accepted by each command, camelCased as Tauri expects. */
export interface IpcArgsMap {
  'get_last_workspace': Record<string, never>;
  'save_last_workspace': { path: string };
  'get_window_workspace': Record<string, never>;
  'get_pending_import': Record<string, never>;
  'get_documents': Record<string, never>;
  'open_workspace': { path?: string | null };
  'get_directory_tree': { workspacePath: string; showHidden?: boolean | null };
  'forge_device_code': { deviceCodeUrl: string; clientId: string; scope: string };
  'forge_device_poll': { tokenUrl: string; clientId: string; deviceCode: string };
  'forge_refresh_token': { tokenUrl: string; clientId: string; refreshToken: string };
  'credential_set': { account: string; secret: string };
  'credential_delete': { account: string };
  'credential_exists': { account: string };
  'forge_request': { kind: string; method: string; url: string; headers?: Record<string, string> | null; body?: string | null };
  'create_document': { id: string; title: string; content: string; filePath?: string | null };
  'update_document': { id: string; title: string; content: string; stage: string; focusMode: boolean };
  'get_document': { id: string };
  'delete_document': { id: string };
  'update_document_path': { id: string; filePath: string };
  'sync_draft_nodes': { documentId: string; nodes: DraftNodeRecord[] };
  'open_or_import_file': { filePath: string };
  'create_file_on_disk': { parentDir: string; name: string };
  'create_directory_on_disk': { parentDir: string; name: string };
  'delete_file_or_dir_on_disk': { path: string };
  'move_or_rename_on_disk': { oldPath: string; newPath: string };
  'write_asset': { docDir: string; fileName: string; bytes: number[] };
  'sandbox_folder_exists': { docDir: string; folder: string };
  'sandbox_read_folder': { docDir: string; folder: string };
  'sandbox_write_file': { docDir: string; folder: string; fileName: string; content: string };
  'asset_exists': { path: string };
  'asset_read_bytes': { path: string };
  'asset_write_bytes': { path: string; bytes: number[] };
  'asset_remove_file': { path: string };
  'asset_rename': { from: string; to: string };
  'asset_read_dir': { path: string };
  'record_sandbox_locally': { docDir: string; folder: string; browser?: string | null; executable?: string | null; flags?: string[] | null };
  'reveal_in_folder': { path: string };
  'open_external_file': Record<string, never>;
  'pick_save_path': { suggestedTitle: string };
  'pick_folder': { title?: string | null };
  'show_unsaved_dialog': { title: string };
  'show_confirm_dialog': { title: string; description: string };
  'show_alert_dialog': { title: string; description: string };
  'show_context_menu': { items: ContextMenuItemDef[]; x?: number | null; y?: number | null };
  'save_snapshot': { documentId: string; snapshot: number[]; label?: string | null; wordCount?: number | null; author?: string | null };
  'get_snapshots': { documentId: string };
  'get_snapshot_data': { id: string };
  'delete_snapshot': { id: string };
  'clear_document_history': { documentId: string };
  'create_snapshot': { documentId: string; snapshot: number[]; label?: string | null; wordCount?: number | null; author?: string | null };
  'save_annotation': { annotation: AnnotationRecord };
  'resolve_annotation': { id: string };
  'save_annotation_replies': { id: string; replies: string };
  'get_annotations': { documentId: string };
  'get_metrics_date_range': { args: unknown };
  'save_daily_metrics': { args: unknown };
  'save_focus_session': { documentId: string; wordsWritten: number; startedAt: string };
  'open_file_in_new_window_command': { workspacePath: string; filePath: string };
  'open_browser_url': { url: string };
  'open_folder_in_new_window_from_path': { path: string };
  'minimize_window': Record<string, never>;
  'maximize_window': Record<string, never>;
  'restore_window': Record<string, never>;
  'close_window': Record<string, never>;
  'get_window_state': Record<string, never>;
  'git_user_name': { path?: string | null };
  'index_workspace': Record<string, never>;
  'index_file': { filePath: string };
  'index_document_content': { documentId: string; markdown: string };
  'search_objects': { query: string; scope?: string | null; docPath?: string | null };
  'find_references': { objectUuid: string };
  'rename_object': { objectUuid: string; newName: string };
  'get_object_by_uuid': { objectUuid: string };
  'get_object_by_marker': { marker: string };
  'get_references_for_document': { documentPath: string };
  'set_transclusion_hash': { objectUuid: string; hash: string };
  'get_transclusion_hash': { objectUuid: string };
  'convert_md_to_html': { markdown: string };
  'export_file_html': { markdown: string };
  'export_file_pdf': { markdown: string };
  'export_file_markdown': { markdown: string };
  'git_is_available': Record<string, never>;
  'git_is_repo': { path: string };
  'setup_sandbox_record_workflow': { workspacePath: string };
  'git_init': { path: string };
  'git_status': { path: string };
  'git_add': { path: string; files: string[] };
  'git_unstage': { path: string; files: string[] };
  'git_commit': { path: string; message: string; files?: string[] | null };
  'git_head': { path: string };
  'git_unpushed': { path: string };
  'git_push': { path: string; remote?: string | null; branch?: string | null; token?: string | null };
  'git_pull': { path: string; remote?: string | null; branch?: string | null; token?: string | null };
  'git_log': { path: string; filePath?: string | null; limit?: number | null; skip?: number | null };
  'git_branches': { path: string };
  'git_current_branch': { path: string };
  'git_checkout': { path: string; branch: string };
  'git_create_branch': { path: string; name: string };
  'git_has_remote_changes': { path: string };
  'git_has_remote': { path: string };
  'git_read_gitignore': { path: string };
  'git_write_gitignore': { path: string; patterns: string[] };
  'git_show_file': { path: string; commit: string; filePath: string };
  'git_ensure_ignores': { path: string };
  'git_add_remote': { path: string; name: string; url: string };
  'git_get_remote_url': { path: string };
  'git_repo_root': { path: string };
  'git_diff': { path: string; filePath: string; staged?: boolean | null };
  'git_discard': { path: string; files: string[] };
  'git_undo_commit': { path: string };
  'git_fetch': { path: string; token?: string | null };
  'git_create_checkpoint': { path: string; filePath: string; label?: string | null };
  'git_checkpoint_log': { path: string; filePath?: string | null };
  'git_clone': { url: string; destination: string; token?: string | null };
  'save_as_document': { id: string };
  'get_auto_save': Record<string, never>;
  'set_auto_save': { enabled: boolean };
  'get_recent_projects': Record<string, never>;
  'add_recent_project': { path: string };
  'clear_recent_projects': Record<string, never>;
  'check_grammar': { text: string; dialect?: string | null };
  'list_local_models': Record<string, never>;
  'download_local_model': { modelId: string };
  'cancel_local_model_download': { modelId: string };
  'delete_local_model': { modelId: string };
  'check_grammar_local_llm': { modelId: string; text: string; styleHints: string[]; language?: string | null };
  'spell_available': Record<string, never>;
  'spell_check_word': { word: string };
  'spell_learn_word': { word: string };
  'get_system_fonts': Record<string, never>;
}

/** Value each command resolves to. */
export interface IpcResultMap {
  'get_last_workspace': string | null;
  'save_last_workspace': null;
  'get_window_workspace': string | null;
  'get_pending_import': PendingImport | null;
  'get_documents': DocumentMeta[];
  'open_workspace': WorkspaceMeta | null;
  'get_directory_tree': FileNode;
  'forge_device_code': DeviceCodeGrant;
  'forge_device_poll': TokenSet | null;
  'forge_refresh_token': TokenSet;
  'credential_set': null;
  'credential_delete': null;
  'credential_exists': boolean;
  'forge_request': ForgeHttpResponse;
  'create_document': DocumentMeta;
  'update_document': SuccessResponse;
  'get_document': DocumentMeta;
  'delete_document': SuccessResponse;
  'update_document_path': SuccessResponse;
  'sync_draft_nodes': null;
  'open_or_import_file': DocumentMeta;
  'create_file_on_disk': string;
  'create_directory_on_disk': string;
  'delete_file_or_dir_on_disk': null;
  'move_or_rename_on_disk': null;
  'write_asset': string;
  'sandbox_folder_exists': boolean;
  'sandbox_read_folder': unknown;
  'sandbox_write_file': null;
  'asset_exists': boolean;
  'asset_read_bytes': number[];
  'asset_write_bytes': null;
  'asset_remove_file': null;
  'asset_rename': null;
  'asset_read_dir': AssetDirEntry[];
  'record_sandbox_locally': string;
  'reveal_in_folder': null;
  'open_external_file': [string, string, string] | null;
  'pick_save_path': string | null;
  'pick_folder': string | null;
  'show_unsaved_dialog': string;
  'show_confirm_dialog': boolean;
  'show_alert_dialog': null;
  'show_context_menu': null;
  'save_snapshot': SnapshotMeta;
  'get_snapshots': SnapshotMeta[];
  'get_snapshot_data': number[];
  'delete_snapshot': null;
  'clear_document_history': null;
  'create_snapshot': SnapshotMeta;
  'save_annotation': null;
  'resolve_annotation': null;
  'save_annotation_replies': null;
  'get_annotations': AnnotationRecord[];
  'get_metrics_date_range': DailyMetricsRow[];
  'save_daily_metrics': null;
  'save_focus_session': FocusSessionMeta;
  'open_file_in_new_window_command': null;
  'open_browser_url': null;
  'open_folder_in_new_window_from_path': null;
  'minimize_window': void;
  'maximize_window': void;
  'restore_window': void;
  'close_window': void;
  'get_window_state': boolean;
  'git_user_name': string | null;
  'index_workspace': null;
  'index_file': null;
  'index_document_content': null;
  'search_objects': ObjectSearchResult[];
  'find_references': ReferenceResult[];
  'rename_object': RenameResult;
  'get_object_by_uuid': unknown | null;
  'get_object_by_marker': unknown | null;
  'get_references_for_document': WorkspaceReference[];
  'set_transclusion_hash': null;
  'get_transclusion_hash': string | null;
  'convert_md_to_html': string;
  'export_file_html': ExportResult;
  'export_file_pdf': ExportResult;
  'export_file_markdown': ExportResult;
  'git_is_available': boolean;
  'git_is_repo': boolean;
  'setup_sandbox_record_workflow': string;
  'git_init': null;
  'git_status': GitStatus;
  'git_add': null;
  'git_unstage': null;
  'git_commit': string;
  'git_head': string;
  'git_unpushed': string[];
  'git_push': null;
  'git_pull': null;
  'git_log': GitCommit[];
  'git_branches': GitBranch[];
  'git_current_branch': string;
  'git_checkout': null;
  'git_create_branch': null;
  'git_has_remote_changes': boolean;
  'git_has_remote': boolean;
  'git_read_gitignore': string[];
  'git_write_gitignore': null;
  'git_show_file': string;
  'git_ensure_ignores': null;
  'git_add_remote': null;
  'git_get_remote_url': string;
  'git_repo_root': string;
  'git_diff': string;
  'git_discard': null;
  'git_undo_commit': null;
  'git_fetch': null;
  'git_create_checkpoint': GitCommit;
  'git_checkpoint_log': GitCommit[];
  'git_clone': CloneResult;
  'save_as_document': SaveAsResult | null;
  'get_auto_save': boolean;
  'set_auto_save': null;
  'get_recent_projects': string[];
  'add_recent_project': null;
  'clear_recent_projects': null;
  'check_grammar': GrammarLint[];
  'list_local_models': LocalModelInfo[];
  'download_local_model': LocalModelInfo;
  'cancel_local_model_download': null;
  'delete_local_model': null;
  'check_grammar_local_llm': string;
  'spell_available': boolean;
  'spell_check_word': SpellCheckResult;
  'spell_learn_word': null;
  'get_system_fonts': string[];
}

export type IpcCommand = keyof IpcArgsMap;
export type IpcArgs<C extends IpcCommand> = IpcArgsMap[C];
export type IpcResult<C extends IpcCommand> = IpcResultMap[C];

/** Every registered command name, for runtime contract checks. */
export const IPC_COMMANDS = [
  'get_last_workspace',
  'save_last_workspace',
  'get_window_workspace',
  'get_pending_import',
  'get_documents',
  'open_workspace',
  'get_directory_tree',
  'forge_device_code',
  'forge_device_poll',
  'forge_refresh_token',
  'credential_set',
  'credential_delete',
  'credential_exists',
  'forge_request',
  'create_document',
  'update_document',
  'get_document',
  'delete_document',
  'update_document_path',
  'sync_draft_nodes',
  'open_or_import_file',
  'create_file_on_disk',
  'create_directory_on_disk',
  'delete_file_or_dir_on_disk',
  'move_or_rename_on_disk',
  'write_asset',
  'sandbox_folder_exists',
  'sandbox_read_folder',
  'sandbox_write_file',
  'asset_exists',
  'asset_read_bytes',
  'asset_write_bytes',
  'asset_remove_file',
  'asset_rename',
  'asset_read_dir',
  'record_sandbox_locally',
  'reveal_in_folder',
  'open_external_file',
  'pick_save_path',
  'pick_folder',
  'show_unsaved_dialog',
  'show_confirm_dialog',
  'show_alert_dialog',
  'show_context_menu',
  'save_snapshot',
  'get_snapshots',
  'get_snapshot_data',
  'delete_snapshot',
  'clear_document_history',
  'create_snapshot',
  'save_annotation',
  'resolve_annotation',
  'save_annotation_replies',
  'get_annotations',
  'get_metrics_date_range',
  'save_daily_metrics',
  'save_focus_session',
  'open_file_in_new_window_command',
  'open_browser_url',
  'open_folder_in_new_window_from_path',
  'minimize_window',
  'maximize_window',
  'restore_window',
  'close_window',
  'get_window_state',
  'git_user_name',
  'index_workspace',
  'index_file',
  'index_document_content',
  'search_objects',
  'find_references',
  'rename_object',
  'get_object_by_uuid',
  'get_object_by_marker',
  'get_references_for_document',
  'set_transclusion_hash',
  'get_transclusion_hash',
  'convert_md_to_html',
  'export_file_html',
  'export_file_pdf',
  'export_file_markdown',
  'git_is_available',
  'git_is_repo',
  'setup_sandbox_record_workflow',
  'git_init',
  'git_status',
  'git_add',
  'git_unstage',
  'git_commit',
  'git_head',
  'git_unpushed',
  'git_push',
  'git_pull',
  'git_log',
  'git_branches',
  'git_current_branch',
  'git_checkout',
  'git_create_branch',
  'git_has_remote_changes',
  'git_has_remote',
  'git_read_gitignore',
  'git_write_gitignore',
  'git_show_file',
  'git_ensure_ignores',
  'git_add_remote',
  'git_get_remote_url',
  'git_repo_root',
  'git_diff',
  'git_discard',
  'git_undo_commit',
  'git_fetch',
  'git_create_checkpoint',
  'git_checkpoint_log',
  'git_clone',
  'save_as_document',
  'get_auto_save',
  'set_auto_save',
  'get_recent_projects',
  'add_recent_project',
  'clear_recent_projects',
  'check_grammar',
  'list_local_models',
  'download_local_model',
  'cancel_local_model_download',
  'delete_local_model',
  'check_grammar_local_llm',
  'spell_available',
  'spell_check_word',
  'spell_learn_word',
  'get_system_fonts',
] as const;
