/**
 * DialCatz — types shared by the main process, the preload bridge and the window.
 *
 * A workspace holds collections (trees of folders and requests) and environments. Personal workspaces live only on
 * this computer; team workspaces come from a DialCatz Den and sync through it (revision numbers, see sync.ts).
 */

import type { CiSetup, CiTarget, CiVariable } from './ci';
import { keyLabel } from './platform';

export type Theme = 'system' | 'light' | 'dark';

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

/** One row of a key / value table (query params, headers, form fields, variables). */
export interface KeyValue {
  key: string;
  value: string;
  enabled: boolean;
  description?: string;
  /** Multipart fields: a file instead of text. */
  type?: 'text' | 'file';
  /** The picked file's path (this computer only: never exported or synced). */
  src?: string;
}

export type BodyMode = 'none' | 'json' | 'text' | 'xml' | 'form' | 'multipart' | 'graphql' | 'jsonrpc' | 'binary';
export interface RequestBody {
  mode: BodyMode;
  /** json / text / xml, and the GraphQL query. */
  raw: string;
  /** form (x-www-form-urlencoded) and multipart (text and file fields). */
  fields: KeyValue[];
  /** GraphQL variables (JSON text). */
  variables?: string;
  /** JSON-RPC (#97): the method (raw holds the params, or the list of calls for a batch), a batch, a notification. */
  rpcMethod?: string;
  rpcBatch?: boolean;
  rpcNotify?: boolean;
  /** binary: the picked file's path (this computer only). */
  file?: string;
}

export type AuthMode = 'none' | 'inherit' | 'bearer' | 'basic' | 'apikey' | 'oauth2';
export type OAuthGrant = 'authorization_code' | 'client_credentials' | 'password' | 'device_code';
/**
 * OAuth 2.0 (#100): how the token is got. Every text may hold {{variables}} (the client secret and the password should
 * be ones). The tokens themselves are never part of this: DialCatz keeps them on this computer (main/oauth.ts) and
 * gets or refreshes one when a request is sent.
 */
export interface OAuthSettings {
  grant: OAuthGrant;
  /** authorization_code: where the browser signs in. */
  authUrl?: string;
  /** device_code: where the code to type in is asked for (RFC 8628). */
  deviceUrl?: string;
  /** The provider's address the others were found from (OpenID Connect discovery); kept to find them again. */
  issuer?: string;
  tokenUrl: string;
  clientId: string;
  clientSecret?: string;
  scope?: string;
  audience?: string;
  /** password grant. */
  username?: string;
  password?: string;
  /** authorization_code: PKCE (S256); on unless false. */
  pkce?: boolean;
  /** The client's id and secret at the token address: a Basic header (default) or fields in the body. */
  clientAuth?: 'basic' | 'body';
  /** authorization_code: the loopback address the browser returns to (OAUTH_REDIRECT when empty). */
  redirectUri?: string;
  /** What goes before the token in the Authorization header (Bearer when empty). */
  headerPrefix?: string;
}
/** The address the browser comes back to after signing in, unless the request names another loopback one. */
export const OAUTH_REDIRECT = 'http://127.0.0.1:47200/callback';
/** A client certificate for a host (mutual TLS, #102): kept on this computer, never with a workspace. */
export interface ClientCert {
  id: string;
  /** api.example.com, *.example.com, or with a port. */
  host: string;
  kind: 'pem' | 'pfx';
  certFile: string;
  keyFile: string;
  pfxFile: string;
  hasPassphrase: boolean;
  /** Why it cannot be used now (a file that moved, a passphrase that is gone); null: ready. */
  problem: string | null;
}
export interface ClientCertInput {
  /** An existing one to change. */
  id?: string;
  host: string;
  kind: 'pem' | 'pfx';
  certFile?: string;
  keyFile?: string;
  pfxFile?: string;
  /** undefined: keep the one it has; '': none. */
  passphrase?: string;
}
/** device_code: what the person has to do while DialCatz waits (shown in the Auth tab, printed by the CLI). */
export interface OAuthDevicePrompt {
  userCode: string;
  verificationUri: string;
  /** The same page with the code filled in, when the provider gives one. */
  verificationUriComplete: string;
  expiresAt: number;
}
/** What a provider says about itself (/.well-known/openid-configuration or oauth-authorization-server). */
export interface OAuthDiscovery {
  issuer: string;
  authUrl: string;
  tokenUrl: string;
  deviceUrl: string;
  scopes: string[];
}
/** What the window may know of a kept token: never the token itself. */
export interface OAuthStatus {
  has: boolean;
  /** ms since the epoch; null: the server gave no lifetime. */
  expiresAt: number | null;
  expired: boolean;
  scope: string;
  tokenType: string;
  /** A refresh token is kept: DialCatz renews by itself. */
  refreshable: boolean;
  obtainedAt: number | null;
  /** Kept across restarts (encrypted on this computer); false: only while DialCatz runs, this system has no secret store. */
  lasting: boolean;
}
export interface RequestAuth {
  mode: AuthMode;
  /** bearer: the token ({{variables}} allowed). oauth2: the token just fetched for one send, never saved. */
  token?: string;
  oauth2?: OAuthSettings;
  username?: string;
  password?: string;
  /** API key: header or query parameter name, value and where it goes. */
  key?: string;
  value?: string;
  in?: 'header' | 'query';
}

export interface RequestSpec {
  method: HttpMethod;
  url: string;
  params: KeyValue[];
  headers: KeyValue[];
  body: RequestBody;
  auth: RequestAuth;
  /** Auto headers switched off for this request (names, see AUTO_HEADERS). */
  autoOff?: string[];
  /** Scripts (JavaScript, run in a sandbox): before the request is built, and after the response (tests). */
  preRequest?: string;
  tests?: string;
  /** ws:// / wss:// requests (#98): speak Socket.IO over the connection (handshake, ping, events by name). */
  socketIo?: boolean;
  /**
   * ws:// / wss:// requests (#99): speak Pusher (Reverb, Sockudo, Soketi): the channels to join on Connect, the app
   * secret for private / presence channels (a {{variable}}), the user id a presence channel joins as.
   */
  pusher?: { channels?: string[]; secret?: string; userId?: string };
  /**
   * ws:// / wss:// requests: the first message, sent once the connection is open when the request runs on its own
   * (the collection runner, the CLI). Raw: the text. Socket.IO: `event` with the text as its args. Pusher: a client
   * event on `channel`. A tab keeps sending whatever is typed in its Message pane.
   */
  wsMessage?: { text: string; event?: string; channel?: string };
  /**
   * grpc:// / grpcs:// requests (#98): the service and method, and the .proto files (paths on this computer) when the
   * server offers no reflection. The message is body.raw (JSON); headers are the call's metadata.
   */
  grpc?: { service?: string; method?: string; protoFiles?: string[] };
}

export interface GrpcMethodInfo {
  name: string;
  requestType: string;
  responseType: string;
  clientStreaming: boolean;
  serverStreaming: boolean;
  /** A request message with every field, to start from (JSON text). */
  example: string;
}
export interface GrpcServiceInfo {
  name: string;
  methods: GrpcMethodInfo[];
}

/** A request as it goes on the wire: variables filled, auth applied, body encoded (shared/request.ts toWire). */
export interface WireRequest {
  method: string;
  url: string;
  headers: [string, string][];
  body?: string;
  /** multipart/form-data parts; the main process builds the body (and the boundary) and reads the files. */
  multipart?: { name: string; value?: string; file?: string }[];
  /** binary body: a file the main process reads. */
  bodyFile?: string;
}

export type ItemKind = 'collection' | 'folder' | 'request';

/** A node of a collection tree. Collections are the roots (parentId null). */
export interface TreeItem {
  id: string;
  kind: ItemKind;
  parentId: string | null;
  name: string;
  sort: number;
  /** Requests only. */
  request?: RequestSpec;
  /** Collections and folders: auth their requests inherit, and a description. */
  auth?: RequestAuth;
  description?: string;
  /** Collections and folders: scripts run for every request inside, collection first, then folders, then the request's own. */
  preRequest?: string;
  tests?: string;
  /** Collections: skip TLS certificate checks for their requests (a local dev server's own certificate). */
  insecure?: boolean;
  /** Collections: the environment their requests use (null: none); not set: the workspace's default environment. */
  environmentId?: string | null;
  /**
   * Collections imported from a sibling app: where the routes came from (`devcatz:<site id>:<app dir>`,
   * `docatz:<project>:<service>`), so importing again — or Open in DialCatz — adds the new routes to it.
   */
  origin?: string;
  /**
   * Collections that follow an OpenAPI / Swagger document (#92): where it is read from, and a hash of the text last
   * taken in, so a changed file or URL is noticed and its changes are offered for review.
   */
  spec?: SpecLink;
  /** Collections: the DevCatz site (and app) it is paired with; see main/devcatzlink.ts. */
  devcatz?: DevcatzLink;
  /** Collections: the DoCatz compose project (and service) it is paired with; see main/docatzlink.ts. */
  docatz?: DocatzLink;
  /** Requests made from a spec (#92): the request as the spec made it, so an update can tell the user's edits apart. */
  specBase?: SpecBase;
  /** Requests made from a spec (#93): the responses the spec describes, to check a response against. */
  specResponses?: SpecResponse[];
  /** Imported from Bruno (#104): where it came from. This computer only: never synced, never in a file. */
  bruno?: BrunoOrigin;
  /** Collections: where "Check in DBCatz" looks. This computer only (connections differ per computer): never synced. */
  database?: { conn: string; db: string };
  /** Requests: the table "Check in DBCatz" opens when the guess from the URL is wrong. This computer only. */
  dbTable?: string;
  /** Sync bookkeeping (team workspaces): the server revision this copy is based on, and unsent local changes. */
  rev?: number;
  dirty?: boolean;
  updatedBy?: string;
  updatedAt?: string;
}

/** A collection paired with a DoCatz compose project's service (main/docatzlink.ts). */
export interface DocatzLink {
  project: string;
  service: string;
  /** The OpenAPI file its routes come from, relative to the compose folder (forward slashes). */
  specFile?: string;
  /** The compose folder's Git remote ("github.com/owner/repo"), to find the project on another computer. */
  repo?: string;
}

/** A collection paired with a DevCatz site's app (main/devcatzlink.ts). */
export interface DevcatzLink {
  siteId: string;
  /** The app's folder in the site ('' = the site itself). */
  app: string;
  /** The OpenAPI file DevCatz lists for that app, relative to the site (forward slashes). */
  specFile?: string;
  /** The site's Git remote ("github.com/owner/repo"), to find the site on a teammate's computer. */
  repo?: string;
}

/**
 * An item imported from Bruno (main/bruno.ts): its file in the Bruno folder, and a hash of each part as it was imported,
 * so a later check tells what Bruno changed from what the user edited here. The collection also holds the folder.
 */
export interface BrunoOrigin {
  file: string;
  base: Record<string, string>;
  folder?: string;
  /** Collections: Bruno's environment name → the environment it became here. */
  environments?: Record<string, string>;
}
export interface BrunoChange {
  key: string;
  kind: 'added' | 'changed' | 'removed';
  item: ItemKind;
  name: string;
  method: string;
  /** changed: the parts that differ, and those that stay because the user edited them here. */
  parts?: string[];
  kept?: string[];
}
export interface BrunoReview {
  collectionId: string;
  folder: string;
  changes: BrunoChange[];
  unchanged: number;
  /** New environments and variable names an update adds (values already here are never touched). */
  environments: string[];
  notes: string[];
}
/** Bruno collections found in a folder, to pick from. */
export interface BrunoChoice {
  token: string;
  folder: string;
  collections: { id: string; name: string; path: string; format: 'bru' | 'yml'; requests: number; environments: string[]; notes: string[] }[];
}
export interface BrunoSummary {
  collections: { id: string; name: string; requests: number; notes: string[] }[];
  environments: string[];
}

/** Where a collection's spec is read from (#92). */
export interface SpecLink {
  kind: 'file' | 'url';
  /** A file path on this computer, or an http(s) address. */
  path: string;
  /** sha256 of the document text the collection last took in. */
  hash: string;
}

/** The parts of a request a spec decides (#92); everything else (auth, scripts, …) is always the user's. */
export interface SpecBase {
  name: string;
  method: HttpMethod;
  url: string;
  params: KeyValue[];
  headers: KeyValue[];
  body: RequestBody;
  description?: string;
}

/**
 * A response an OpenAPI operation describes (#93): its status ("200", "2XX" or "default"), content types, and body
 * schema with every $ref followed (a JSON Schema / OpenAPI schema object; left out when the spec has none or it is huge).
 */
export interface SpecResponse {
  status: string;
  types: string[];
  schema?: Record<string, unknown>;
  /** The spec's own example body for it (#94: what the mock answers), when it gives one. */
  example?: unknown;
}

/** A mock server made from a collection's spec (#94), running on this computer. */
export interface MockState {
  workspaceId: string;
  collectionId: string;
  name: string;
  url: string;
  port: number;
  /** Requests of the collection the mock can answer (they carry the spec's responses). */
  routes: number;
  /** The latest calls, newest first. */
  hits: { at: number; method: string; path: string; status: number; route: string | null }[];
  /** The collection follows a spec file inside a DevCatz site: that site, and the file's path in it (forward slashes). */
  siteId?: string;
  specFile?: string;
  /** DevCatz serves it under a domain of its own (DevCatz installed and has picked it up): that domain and its page. */
  devcatz?: { domain: string; url: string; link: string };
  /** The same from DoCatz. */
  docatz?: { domain: string; url: string; link: string };
  /** The DoCatz project and service the collection is paired with (bridge.json: DoCatz matches mocks on them). */
  docatzOf?: { project: string; service: string; specFile?: string };
}

/** One difference between a collection and its spec (#92). `key` is the route ("GET /users/:"). */
export interface SpecChange {
  key: string;
  kind: 'added' | 'changed' | 'removed';
  name: string;
  method: string;
  url: string;
  /** changed / removed: the request in the collection. */
  requestId?: string;
  /** changed: which parts the spec changed (name, method, url, params, headers, body, description). */
  parts?: string[];
  /** changed: parts the user edited that the spec changed too — the user's version stays. */
  kept?: string[];
  /** changed: no record of what the spec made before (imported before #92), so ticking takes the spec's version. */
  noBase?: boolean;
}

export interface SpecReview {
  collectionId: string;
  /** Where the document came from, for the dialog ("api.yaml", "https://…/openapi.json", "DevCatz · shop"). */
  source: string;
  changes: SpecChange[];
  /** Requests that match the spec already. */
  unchanged: number;
}

export interface EnvVariable {
  key: string;
  /** Local value. In team workspaces only names are shared; values stay on this computer. */
  value: string;
  enabled: boolean;
  secret: boolean;
}

/** Values a team member chose to share (team workspaces): stored on the Den, loaded by others on request. */
export interface SharedValues {
  by: string;
  byId: string;
  at: string;
  values: Record<string, string>;
}

export interface Environment {
  id: string;
  name: string;
  variables: EnvVariable[];
  /** Team workspaces only, opt-in: a snapshot of values someone shared. Variable values are otherwise local. */
  shared?: SharedValues;
  rev?: number;
  dirty?: boolean;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  /** null = personal (this computer only); else the server connection it syncs with. */
  serverId: string | null;
  /** Team workspaces: the workspace's id on the server. */
  remoteId?: string;
  /** The member's role on a team workspace. */
  role?: Role;
  /** Folder workspaces (git sharing): the folder its collections and environment names live in, as files. */
  folder?: string;
}

/** How this computer shows a workspace's sidebar: personal, never synced to a Den. */
export interface SidebarLayout {
  groups: { id: string; name: string }[];
  /** Collection id → group id. */
  groupOf: Record<string, string>;
  /** Starred collections and requests, in the order starred. */
  favorites: string[];
  collapsed: string[];
  sortBy: 'default' | 'name';
  /** The environment list's own groups, favourites and order (Variables sidebar). */
  env?: EnvLayout;
}
/** How this computer arranges the environment list: groups, favourites, collapsed groups and the dragged order. */
export interface EnvLayout {
  groups: { id: string; name: string }[];
  /** Environment id → group id. */
  groupOf: Record<string, string>;
  favorites: string[];
  collapsed: string[];
  /** Environment ids in the order the user dragged them (others follow in their own order). */
  order: string[];
  sortBy: 'default' | 'name';
}
export const emptyEnvLayout = (): EnvLayout => ({ groups: [], groupOf: {}, favorites: [], collapsed: [], order: [], sortBy: 'default' });
export const emptyLayout = (): SidebarLayout => ({ groups: [], groupOf: {}, favorites: [], collapsed: [], sortBy: 'default', env: emptyEnvLayout() });

export interface Workspace extends WorkspaceSummary {
  items: TreeItem[];
  layout: SidebarLayout;
  environments: Environment[];
  activeEnvironmentId: string | null;
  /** Workspace-wide variables (globals), local only. */
  globals: EnvVariable[];
  /** Team workspaces: the last server revision pulled, ids deleted locally and not yet pushed, last sync result. */
  revision?: number;
  deleted?: string[];
  syncedAt?: string;
  syncError?: string;
  /** Team workspaces: my changes to a folder, collection or environment that a teammate's change won over (TODO #41). */
  conflicts?: SyncConflict[];
  /** Folder workspaces: why the folder could not be read or written (it moved, a file has a mistake …). */
  folderError?: string;
}

/**
 * A change of mine the server turned down because a teammate changed the same folder, collection or environment
 * first (or deleted it). Their version is in the workspace; mine waits here until I keep theirs or use mine.
 */
export interface SyncConflict {
  id: string;
  kind: 'collection' | 'folder' | 'environment';
  name: string;
  /** The teammate and when (from the server's copy). */
  by: string | null;
  at: string | null;
  /** What differs: name, place, auth, notes, settings, variables … ('deleted': they deleted it). */
  fields: string[];
  mine: TreeItem | Environment;
  /** The server's revision of it when the conflict happened (a "use mine" builds on it, also after a delete). */
  rev?: number;
}

export interface ResponseCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
}

export interface HttpResponse {
  ok: boolean;
  status: number;
  statusText: string;
  headers: [string, string][];
  /** Body as text (UTF-8) when it looks like text, else '' and `binary` true. */
  body: string;
  binary: boolean;
  /** Binary bodies up to 10 MB, base64 (image / PDF preview, hex view). */
  bodyBase64?: string;
  /** Content type without parameters (e.g. application/json). */
  contentType: string;
  size: number;
  /** Times in ms. */
  timings: { total: number; ttfb: number };
  /** The final URL after redirects. */
  url: string;
  redirected: boolean;
  /** Was the body cut at the size limit. */
  truncated: boolean;
  /** An SSE answer that goes on: its events follow live (SendOptions.stream). */
  streaming?: boolean;
  /** An SSE answer collected for a few seconds and then closed (runner, clients). */
  streamCut?: boolean;
  /** A gRPC answer (#98): its status code and name; status above is the closest HTTP status. */
  grpc?: { code: number; name: string; details: string; messages: number };
}

export interface SendResult {
  response?: HttpResponse;
  /** A network-level failure (DNS, refused, TLS, timeout, cancelled). */
  error?: string;
  /** The request as actually sent (variables filled in). */
  sent: { method: string; url: string; headers: [string, string][]; body?: string };
}

export interface SendOptions {
  timeoutMs?: number;
  followRedirects?: boolean;
  /** Skip TLS certificate checks (self-signed dev servers). */
  insecure?: boolean;
  /**
   * A text/event-stream (SSE) answer: true (request tabs) hands it back at once and its events follow live (onSse);
   * otherwise (runner, clients) the first SSE_COLLECT_MS of it is collected and returned like any body.
   */
  stream?: boolean;
}

/** One Server-Sent Event, or the end of the stream (a request tab's live SSE answer). */
export interface SseEvent {
  token: string;
  type: 'event' | 'end' | 'error';
  at: number;
  /** event: the event's name ('message' when it gives none), data (lines joined), id, retry. */
  event?: string;
  data?: string;
  id?: string;
  retry?: number;
  /** end / error: why it stopped. */
  reason?: string;
}

/** Something that happened on a WebSocket tab. `in` / `out` are messages; binary ones as base64 (first 4 KB). */
export interface WsEvent {
  token: string;
  type: 'connecting' | 'open' | 'in' | 'out' | 'error' | 'close';
  at: number;
  data: string;
  binary?: boolean;
  size?: number;
  /** Socket.IO (#98): the event's name (in / out), or what the packet was (connect, disconnect, connect error). */
  event?: string;
}

export interface HistoryEntry {
  id: string;
  at: string;
  workspaceId: string;
  /** The saved request it came from, if any. */
  itemId: string | null;
  name: string;
  request: RequestSpec;
  status: number | null;
  error?: string;
  timeMs: number;
  size: number;
}

// ------------------------------------------------------------------ team servers

export type Role = 'owner' | 'editor' | 'viewer';

export interface ServerIdentity {
  member: { id: string; name: string; email: string; avatarUrl?: string };
  device: string;
  workspaces: { id: string; name: string; role: Role }[];
}

/** Who has which request open in a team workspace (from the Den's live events). */
export interface PresenceEntry {
  memberId: string;
  name: string;
  device: string;
  itemId: string | null;
  at: number;
}

/** A DialCatz Den this app is connected to. The token is in the system's secret store, never here. */
export interface ServerConnection {
  id: string;
  url: string;
  identity: ServerIdentity | null;
  /** Workspaces of this server shown in the app (subscribed). */
  workspaceIds: string[];
  connectedAt: string;
  lastError?: string;
  /** The member's photo, fetched by the main process and kept as a small data: URL (no remote images in the window). */
  avatar?: string;
}

/** What `dialcatz://connect?server=…&code=…` asks for; shown to the user before anything is sent. */
export interface ConnectRequest {
  server: string;
  code: string;
}

// ------------------------------------------------------------------ settings + AI (shared with all Catzoid apps)

export type AiProvider = 'anthropic' | 'openai' | 'gemini' | 'zai' | 'deepseek' | 'mistral' | 'xai' | 'groq' | 'openrouter' | 'ollama' | 'openai-compatible';
export interface AiProviderInfo {
  id: AiProvider;
  name: string;
  /** Where its API key is made (empty: no key needed). */
  keyUrl: string;
  baseUrl: string;
  models: string[];
}
/** Kept the same as the other Catzoid apps' list. */
export const AI_PROVIDERS: AiProviderInfo[] = [
  { id: 'anthropic', name: 'Anthropic (Claude)', keyUrl: 'https://console.anthropic.com/settings/keys', baseUrl: 'https://api.anthropic.com', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] },
  { id: 'openai', name: 'OpenAI (GPT)', keyUrl: 'https://platform.openai.com/api-keys', baseUrl: 'https://api.openai.com/v1', models: ['gpt-5', 'gpt-5-mini', 'gpt-4.1'] },
  { id: 'gemini', name: 'Google (Gemini)', keyUrl: 'https://aistudio.google.com/apikey', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', models: ['gemini-2.5-pro', 'gemini-2.5-flash'] },
  { id: 'zai', name: 'Z.ai (GLM)', keyUrl: 'https://z.ai/manage-apikey/apikey-list', baseUrl: 'https://api.z.ai/api/paas/v4', models: ['glm-5.3', 'glm-5.2'] },
  { id: 'deepseek', name: 'DeepSeek', keyUrl: 'https://platform.deepseek.com/api_keys', baseUrl: 'https://api.deepseek.com/v1', models: ['deepseek-chat', 'deepseek-reasoner'] },
  { id: 'mistral', name: 'Mistral', keyUrl: 'https://console.mistral.ai/api-keys', baseUrl: 'https://api.mistral.ai/v1', models: ['mistral-large-latest', 'codestral-latest'] },
  { id: 'xai', name: 'xAI (Grok)', keyUrl: 'https://console.x.ai', baseUrl: 'https://api.x.ai/v1', models: ['grok-4', 'grok-3-mini'] },
  { id: 'groq', name: 'Groq', keyUrl: 'https://console.groq.com/keys', baseUrl: 'https://api.groq.com/openai/v1', models: ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b'] },
  { id: 'openrouter', name: 'OpenRouter (many models)', keyUrl: 'https://openrouter.ai/keys', baseUrl: 'https://openrouter.ai/api/v1', models: ['anthropic/claude-sonnet-4.5', 'openai/gpt-5', 'google/gemini-2.5-pro'] },
  { id: 'ollama', name: 'Ollama (local, offline)', keyUrl: '', baseUrl: 'http://localhost:11434', models: ['qwen2.5-coder', 'llama3.1'] },
  { id: 'openai-compatible', name: 'OpenAI-compatible server', keyUrl: '', baseUrl: 'http://localhost:1234/v1', models: [] },
];
export const aiProvider = (id: AiProvider) => AI_PROVIDERS.find((p) => p.id === id) ?? AI_PROVIDERS[0];

export type AiFeature = 'ask' | 'explain' | 'tests' | 'body';
/** DialCatz's AI features: each can be switched off in Settings → AI; `sends` says what leaves the computer. */
export const AI_FEATURES: { id: AiFeature; label: string; hint: string; sends: string }[] = [
  { id: 'ask', label: `Ask DialCatz (${keyLabel('mod+K')})`, hint: 'The ✦ button: say what you need in plain words; DialCatz proposes requests and variables you add with a click.', sends: 'collection, folder and request names, methods and URLs, variable names (never their values), the open request without its secrets' },
  { id: 'explain', label: 'Explain a response', hint: 'Why a request failed or what a response means, with what to try next.', sends: 'the request (method, URL, header names; auth and cookies masked) and the response status, headers and the first 12 KB of the body' },
  { id: 'tests', label: 'Write tests', hint: 'A tests script for the request, from its last response.', sends: 'the request and the shape of its last response (first 12 KB)' },
  { id: 'body', label: 'Generate a body', hint: 'A request body (JSON, form fields) from a sentence, e.g. “a new user with an address”.', sends: 'the request (method, URL, current body) and what you asked for' },
];

/** One turn of an AI conversation. */
export interface AiTurn {
  role: 'user' | 'assistant';
  text: string;
}

/** Ask DialCatz: what the model may propose (each step is applied only when the user clicks it). */
export type AskAction =
  /** collectionId: an existing collection's id; collectionName: a collection created in the same answer (by name). */
  | { type: 'createRequest'; name: string; method: HttpMethod; url: string; headers: { key: string; value: string }[]; bodyMode: 'none' | 'json' | 'text' | 'form'; body: string; collectionId: string | null; collectionName?: string }
  | { type: 'openRequest'; itemId: string; name: string }
  | { type: 'setVariable'; key: string; value: string; secret: boolean }
  /** A table in DBCatz (conn "" when DBCatz is not installed: the button offers it). */
  | { type: 'openInDbcatz'; conn: string; connName: string; db: string; table: string; col: string; val: string }
  /** New containers: a collection, a folder in one, an environment with variable names (values only when given). */
  | { type: 'createCollection'; name: string; description: string }
  | { type: 'createFolder'; name: string; collectionId: string | null; collectionName: string }
  | { type: 'createEnvironment'; name: string; variables: { key: string; value: string; secret: boolean }[] }
  /** Collections or environments into a sidebar group (made when missing): existing ids, or names created in this answer. */
  | { type: 'groupItems'; target: 'collections' | 'environments'; group: string; ids: string[]; names: string[] };
export interface AskAnswer {
  reply: string;
  actions: AskAction[];
}
export interface AskContext {
  workspace: string;
  environment: string | null;
  variables: string[];
  collections: { id: string; name: string; requests: { id: string; name: string; method: string; url: string; folder: string }[] }[];
  environments: { id: string; name: string }[];
  /** The sidebar groups of this computer, by name, with what is in them. */
  groups: { collections: { name: string; items: string[] }[]; environments: { name: string; items: string[] }[] };
  open: {
    name: string;
    method: string;
    url: string;
    headers: string[];
    body: string;
    /** "Check in DBCatz": its collection's DBCatz connection and database, and the table its last call touched. */
    database?: { conn: string; db: string } | null;
    table?: { name: string; col?: string; val?: string } | null;
    status?: number | null;
  } | null;
}
export interface ExplainAnswer {
  summary: string;
  cause: string;
  fixes: string[];
}

export interface AiSettings {
  /** DialCatz's own switch (not shared). */
  enabled: boolean;
  /** Features switched off (DialCatz's own; each is on while AI is on). */
  off: AiFeature[];
  provider: AiProvider;
  models: Partial<Record<AiProvider, string>>;
  baseUrls: Partial<Record<AiProvider, string>>;
  /** Providers with a key in the shared secret store (names only; keys never reach the window). */
  keys: AiProvider[];
}

export interface RequestDefaults {
  timeoutMs: number;
  followRedirects: boolean;
  insecure: boolean;
  /** Which auto headers new requests start with (name → on). */
  autoHeaders: Record<string, boolean>;
}

/** An installed web browser (Settings → General → Open with; shared with the Catzoid apps). */
export interface BrowserInfo {
  name: string;
  /** The app bundle (/Applications/Google Chrome.app), the program (.exe) or the .desktop file. */
  path: string;
  /** Its app icon as a data URL ('' when the OS gave none). */
  icon: string;
}
export interface BrowsersState {
  list: BrowserInfo[];
  /** What the OS opens https links with (null when it could not be read). */
  systemDefault: BrowserInfo | null;
}

export interface DialCatzSettings {
  theme: Theme;
  /** The browser web links open in ('' = the system default); shared with the Catzoid apps. */
  browser: string;
  ai: AiSettings;
  requests: RequestDefaults;
  mcatzp: McatzpSettings;
  support: SupportState;
}
export type DialCatzSettingsPatch = { theme?: Theme; browser?: string; ai?: Partial<Omit<AiSettings, 'keys'>>; requests?: Partial<RequestDefaults>; mcatzp?: Partial<Omit<McatzpSettings, 'clients'>>; support?: Partial<Pick<SupportState, 'later' | 'laterAt' | 'off' | 'replySeen' | 'heardAsked' | 'never'>> };

/**
 * Support Catzoid (Catzoid #94): when this DialCatz first ran with the feature (the corner card waits 7 days after
 * it; set by the main process), how many times the card was put off with Not now, when that last was, and whether it
 * is off for good (Don't show again, or the user already joined / donated from it). Settings → About keeps the links
 * either way. DialCatz's own, per computer.
 */
export interface SupportState {
  since: number | null;
  later: number;
  laterAt: number | null;
  off: boolean;
  /** Your rating (Catzoid #96): what the site answered — the cleaned text and whether it is shown yet. Main process only. */
  rating: SupportRating | null;
  /** A rating sent without a connection: it goes by itself later. Main process only. */
  ratingQueued: { rating: number; text: string | null; at: number } | null;
  /** The `rating.repliedAt` already shown in Settings → About: the dot on the rail's heart goes then. */
  replySeen: string | null;
  /** "How did you hear about DialCatz?" (Catzoid #101): the answer given (kept even while it waits to be sent). Main process only. */
  heard: SupportHeard | null;
  /** An answer given without a connection: it goes by itself later. Main process only. */
  heardQueued: SupportHeard | null;
  /** The question was shown on its own once (after Not now, or for an install that rated before it existed). */
  heardAsked: boolean;
  /** Don't show again was pressed on the corner card: the question is then asked in Settings → About only. */
  never: boolean;
}
/** One answer to "How did you hear about DialCatz?" (Catzoid #101): detail is the Other text or the Catzoid app's id. */
export interface SupportHeard {
  source: string;
  detail: string | null;
  at: number;
}
/** One answer offered for "How did you hear about DialCatz?" (Catzoid #101). */
export interface HeardSource {
  id: string;
  label: string;
}
/** One rating of DialCatz (Catzoid #96). status: none = stars only; pending = the text waits for the team. */
export interface SupportRating {
  rating: number;
  text: string | null;
  status: 'none' | 'pending' | 'approved' | 'hidden';
  version: string;
  sentAt: number;
  /** The Catzoid team's reply (catzoid.com/admin/reviews), plain text with line breaks, and when it was written. */
  reply?: string | null;
  repliedAt?: string | null;
}

/** Settings → MCatzP: the local channel an AI client reaches DialCatz through. DialCatz's own, per computer. */
export interface McatzpSettings {
  /** The switch. Off by default. */
  on: boolean;
  /** Every workspace is shared, new ones too. */
  all: boolean;
  /** Workspaces shared one by one (ids). */
  workspaces: string[];
  /** Variable values go out too, secret ones masked. Off: only their names. */
  values: boolean;
  /** History and responses go out too (they can hold personal data). Off: only the saved requests. */
  responses: boolean;
  /** Git repositories (status, history, diffs). Off by default: they are not tied to a shared workspace. */
  git: boolean;
  /** Clients may ask for changes and to send requests, each confirmed in a dialog. Off: they only read. */
  changes: boolean;
  /** Approved clients, until Revoke. Set by the main process only. */
  clients: { name: string; approvedAt: string }[];
}

export interface McatzpActivity {
  time: string;
  client: string;
  method: string;
  action?: string;
  tier?: 'read' | 'change' | 'destructive';
  outcome: 'ok' | 'refused' | 'declined' | 'failed';
  reason?: string;
}

/** `pair`: may this client connect at all? `change`: may it do this (built from the real parameters)? */
export type McatzpAsk =
  | { id: string; kind: 'pair'; client: string; version: string | null }
  | { id: string; kind: 'change'; client: string; title: string; facts: { label: string; value: string }[]; allowSession: boolean; /** Destructive: this must be typed to allow it. */ typeName?: string };

/** A collection run a client started: it runs in the window and shows there. */
export interface McatzpRun {
  id: string;
  target: string;
  total: number;
  finished: boolean;
  stopped: boolean;
  rows: { iteration: number; name: string; method: string; url: string; status: number | null; timeMs: number; passed: number; failed: number; error?: string; failures: string[] }[];
}

/** The MCatzP program on this computer and what the site offers it (Settings → MCatzP). */
/** Uninstall MCatzP (the host package's result, MCatzP 1.0.4). */
export interface McatzpUninstallResult {
  removedFrom: McatzpTarget['id'][];
  failed: { id: McatzpTarget['id']; error: string }[];
  binary: 'removed' | 'kept' | 'none';
  keptPath: string | null;
  /** How a kept copy goes: `brew uninstall mcatzp`, `npm uninstall -g mcatzp`, `bun remove -g mcatzp`; null when not known. */
  removeCommand: string | null;
  /** Windows: the copy was running, so it was moved into the temp folder (swept by the next install or uninstall). */
  movedAside: string | null;
}

export interface McatzpSetup {
  path: string | null;
  version: string | null;
  /** `catzoid`: installed from here, updated from here. Others update their own way (Homebrew, npm). */
  source: 'catzoid' | 'homebrew' | 'other' | null;
  latest: string | null;
  /** The site has no build for this computer. */
  noBuild: boolean;
  /** The site could not be asked. */
  error: string | null;
  /** The site was asked; until then latest and noBuild say nothing. */
  checked: boolean;
  /** After Install / Update on Windows: the copy AI assistants were running was moved aside; they keep it until they restart (MCatzP #29). */
  movedAside?: boolean;
}
/** An AI assistant MCatzP can be added to. */
export interface McatzpTarget {
  id: 'claude-code' | 'zcode' | 'claude-desktop' | 'cursor' | 'windsurf' | 'vscode' | 'cline' | 'gemini' | 'codex' | 'opencode' | 'copilot' | 'kiro' | 'antigravity' | 'qwen' | 'lmstudio' | 'roo' | 'amp' | 'warp' | 'zed';
  label: string;
  /** It is on this computer. */
  found: boolean;
  /** What its mcatzp entry runs; null when it has none. */
  command: string | null;
  /** The entry runs the copy in use. */
  current: boolean;
  /** The account signed in to it, when the assistant keeps that on this computer. */
  account?: string;
}
/** Who is approved in one Catzoid app (each app's bridge.json). */
export interface McatzpApproval {
  id: 'devcatz' | 'dbcatz' | 'dialcatz' | 'docatz';
  name: string;
  clients: string[];
}
export interface McatzpInstallProgress {
  phase: 'download' | 'install';
  received: number;
  total: number;
}

/** A tab as the window holds it, for a client: what the Requests section shows, secrets masked in the main process. */
export interface McatzpTab {
  id: string;
  workspaceId: string;
  name: string;
  method: string;
  url: string;
  dirty: boolean;
  sending: boolean;
  active: boolean;
  kind: 'http' | 'websocket';
  status: number | null;
  error: string | null;
  timeMs: number | null;
  sentAt: string | null;
}
/** A tab's last response, or a WebSocket tab's log. */
export interface McatzpTabResponse extends McatzpTab {
  statusText: string | null;
  headers: [string, string][];
  body: string;
  binary: boolean;
  contentType: string | null;
  size: number | null;
  truncated: boolean;
  sent: { method: string; url: string; headers: [string, string][] } | null;
  tests: { name: string; passed: boolean; error?: string }[];
  /** What the request's scripts logged, and why one failed. */
  scriptLogs: string[];
  scriptError: string | null;
  log: { dir: string; text: string; at: number }[];
  /** A live SSE answer: whether it is still open and its latest events. */
  events?: { open: boolean; list: { event: string; data: string; id?: string; at: number }[] };
}

/** A local site DevCatz runs (read from DevCatz). */
/** One app of a DevCatz site (a monorepo has several: web, api …), from DevCatz's bridge.json. */
export interface DevCatzApp {
  dir: string;
  name: string;
  framework: string;
  kind: 'web' | 'api' | 'assets';
  url: string | null;
}
/** An OpenAPI document DevCatz found for a site: a file in the project, or a URL a running app serves. */
export interface DevCatzOpenApi {
  app: string;
  file?: string;
  url?: string;
}
export interface DevCatzSite {
  id: string;
  name: string;
  domain: string;
  path: string;
  /** The site's repository already holds a DialCatz workspace (`<path>/dialcatz/dialcatz.yml`, git sharing). */
  workspace?: boolean;
  url: string;
  framework: 'laravel' | 'nestjs' | 'node' | 'web' | 'go' | 'python' | 'other';
  hasEnv: boolean;
  running: boolean;
  /** From bridge.json (empty with an older DevCatz). */
  apps: DevCatzApp[];
  openapi: DevCatzOpenApi[];
}

/** One container of a DoCatz compose project, from DoCatz's bridge.json. */
export interface DoCatzService {
  service: string;
  /** The container's name (for `docker exec`). */
  container: string;
  running: boolean;
  /** https://<service>.<project>.docatz.<tld>; null while stopped, or for a service with no page. */
  url: string | null;
  /** What it is built from (nestjs, laravel, nuxt, go …); null for a plain image. */
  framework: string | null;
  library: string | null;
  /** Serves an API (rather than a web front end): first pick for baseUrl. */
  api: boolean;
}
/** A compose project DoCatz runs: its HTTP services (databases, caches and mail servers left out). */
export interface DoCatzProject {
  name: string;
  /** The compose folder, and the compose file in it (for docatz://compose). */
  dir: string | null;
  composeFile: string | null;
  running: boolean;
  /** DoCatz keeps a .env for it (`<DoCatz data>/env/<project>.env`), or the compose folder has one. */
  hasEnv: boolean;
  services: DoCatzService[];
}

/**
 * What Postman has, to pick from before moving: one group per Postman workspace (an export is one group). Ids are
 * Postman's uids with an API key, positions in the export otherwise. `token` names the export read in the main process.
 */
export interface PostmanChoice {
  token: string;
  groups: { name: string; collections: { id: string; name: string; requests?: number }[]; environments: { id: string; name: string }[] }[];
  /** Whether there are globals to bring (with an API key: unknown until read, so true). */
  globals: boolean;
  skipped: string[];
}
/** What to bring over from a PostmanChoice. */
export interface PostmanPick {
  collections: string[];
  environments: string[];
  globals: boolean;
}

// ------------------------------------------------------------------ Git section (ported from DevCatz)

export type GitHostKind = 'github' | 'gitlab' | 'gitea' | 'bitbucket';

/** A connected hosting account, shared with the Catzoid apps (its token is in the Keychain item "Catzoid Git"). */
export interface GitAccount {
  id: string;
  kind: GitHostKind;
  /** Web URL: https://github.com, https://gitlab.example.com … */
  baseUrl: string;
  username: string;
  name: string | null;
  avatarUrl: string | null;
  addedAt: string;
}

export interface GitRepo {
  fullName: string;
  name: string;
  description: string | null;
  private: boolean;
  fork: boolean;
  defaultBranch: string | null;
  cloneHttps: string;
  cloneSsh: string | null;
  webUrl: string;
  updatedAt: string | null;
}

export interface GitSummary {
  branch: string | null;
  detached: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** Changed, added, deleted and untracked files. */
  changed: number;
  conflicts: number;
  /** A merge / rebase / cherry-pick / revert waiting to be finished. */
  operation: 'merge' | 'rebase' | 'cherry-pick' | 'revert' | null;
}

export interface GitFile {
  path: string;
  /** Renamed / copied from. */
  from: string | null;
  /** Porcelain codes: index (staged) and worktree letters (M A D R C U ? .). */
  index: string;
  worktree: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflict: boolean;
}

export interface GitRemote {
  name: string;
  url: string;
  /** Parsed host / owner / repo and the matching connected account, if any. */
  host: string | null;
  owner: string | null;
  repo: string | null;
  webUrl: string | null;
  accountId: string | null;
  kind: GitHostKind | null;
}

export interface GitStatus extends GitSummary {
  root: string;
  head: string | null;
  files: GitFile[];
  remotes: GitRemote[];
  stashes: number;
  /** Commit author identity (git config user.name / user.email). */
  identity: { name: string | null; email: string | null };
  last: GitCommit | null;
}

export interface GitCommit {
  sha: string;
  short: string;
  parents: string[];
  author: string;
  email: string;
  date: string;
  subject: string;
  refs: string[];
}

export interface GitBranch {
  name: string;
  remote: boolean;
  current: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  sha: string;
  subject: string;
  date: string;
}

export interface GitStash {
  ref: string;
  message: string;
  date: string;
}

export interface GitTag {
  name: string;
  sha: string;
  date: string;
  subject: string;
}

/** An open pull / merge request of the site's repository. */
export interface GitPull {
  number: number;
  title: string;
  author: string;
  draft: boolean;
  head: string;
  base: string;
  url: string;
  updatedAt: string;
  /** CI result of the head commit (GitHub check runs, GitLab pipeline …), null = none / unknown. */
  checks: 'success' | 'failure' | 'pending' | null;
  /** Review / merge state as the host words it (approved, changes requested, mergeable …). */
  review: string | null;
}

export interface GitSshKey {
  path: string;
  type: string;
  comment: string;
  fingerprint: string;
  publicKey: string;
}

/** A clone in progress (Git → Clone). */
export interface GitCloneTask {
  url: string;
  dest: string;
  /** Last output lines (progress lines replace each other). */
  lines: string[];
  done: boolean;
  error: string | null;
}

/** A repository in the Git section: a folder workspace's, one the user added, or one cloned here. */
export interface GitRepoEntry {
  id: string;
  name: string;
  path: string;
  /** Added by the user (or cloned here); a folder workspace's repository is listed without that. */
  added: boolean;
  /** Folder workspaces inside it. */
  workspaces: { id: string; name: string }[];
  /** A DialCatz workspace folder in it (its root, or dialcatz/), opened or not. */
  workspaceFolder: string | null;
  /** null: not a Git repository (yet). */
  summary: GitSummary | null;
  /** A long operation running (fetch, pull, push …). */
  busy: string | null;
}

export interface GitWorktree {
  path: string;
  branch: string | null;
  head: string | null;
  main: boolean;
  locked: boolean;
  prunable: boolean;
  /** Commits that would be lost with it. */
  unpushed: number;
}

export interface GitState {
  /** `git --version`, null when git is missing (Xcode Command Line Tools not installed). */
  version: string | null;
  /** The first `git --version` has answered: before it a null version means "not known yet", not "missing". */
  checked: boolean;
  accounts: GitAccount[];
  clone: GitCloneTask | null;
  /** Default folder new clones go into (the folder most repositories live in). */
  cloneDir: string;
  repos: GitRepoEntry[];
}

export type GitSyncAction = 'fetch' | 'pull' | 'pull-rebase' | 'push' | 'push-force';


/** A changed file in a folder workspace (its path inside the folder, and the item it is). */
export interface FolderGitChange {
  path: string;
  kind: 'added' | 'modified' | 'deleted' | 'renamed' | 'conflict';
  label: string;
}
/** Run in CI (#103). */
export interface CiPlan {
  /** The workspace is a folder workspace: its files are what CI runs. Else the collection is written next to the workflow. */
  inRepo: boolean;
  /** Its repository's root; null for a folder that is not in one, or no folder. */
  root: string | null;
  target: CiTarget;
  variables: CiVariable[];
  /** Items whose credentials are written out instead of in a {{variable}}. */
  literals: string[];
  requests: number;
  tested: number;
}
export interface CiSaved {
  root: string;
  /** Written, from the root. Empty when something is in the way (exists). */
  files: string[];
  notes: string[];
  exists: string[];
}

/** Git state of a folder workspace's folder. */
export interface FolderGitStatus {
  repo: boolean;
  gitMissing?: boolean;
  root?: string;
  branch?: string;
  upstream?: string | null;
  hasRemote?: boolean;
  /** origin's URL. */
  remoteUrl?: string;
  ahead: number;
  behind: number;
  changes: FolderGitChange[];
  conflicts: string[];
  merging: boolean;
  /** The last fetch's trouble, said plainly. */
  error?: string;
}

/** Export files: DialCatz's own format, or Postman's (for people who open them in Postman). */
export type ExportFormat = 'dialcatz' | 'postman';

/** A connection DBCatz shares in its bridge.json (no passwords): a saved one, or a DevCatz service (svc:<id>). */
export interface DbCatzConnection {
  id: string;
  name: string;
  engine: 'mysql' | 'mariadb' | 'postgres' | 'sqlite' | 'redis' | 'valkey' | 'mongodb' | 'elasticsearch';
  host: string | null;
  port: number | null;
  database: string | null;
  source: 'saved' | 'devcatz';
}
/** What "Check in DBCatz" opens: a connection's database and table, optionally one row (col = val). */
export interface DbCatzTarget {
  conn: string;
  db: string;
  table?: string;
  col?: string;
  val?: string;
}

/** What a Postman migration found (and imported). */
export interface PostmanSummary {
  collections: { name: string; requests: number; notes: string[] }[];
  environments: string[];
  globals: number;
  skipped: string[];
}

export interface AppInfo {
  version: string;
  platform: NodeJS.Platform;
  dataDir: string;
  /** The Catzoid site address shared by the Catzoid apps (links in Settings → About). */
  site: string;
  /** Settings → About's details. */
  arch: string;
  os: string;
  electron: string;
  chrome: string;
  node: string;
}

// ------------------------------------------------------------------ updates, uninstall, reports (Catzoid #54 / #55 / #65)

export type UpdateChannel = 'stable' | 'beta';
export interface UpdatePrefs {
  /** Check 30 s after launch and every 6 hours. */
  auto: boolean;
  channel: UpdateChannel;
  /** A notification once per new version. */
  notify: boolean;
  /** "Skip this version". */
  skipped: string | null;
  lastChecked: number | null;
  /** What's New opens by itself when a new version is found (Catzoid #97); off = only the dot, Settings and the notification. */
  dialog: boolean;
  /** When the dialog last opened by itself: Later brings it back on the next launch or 24 h after this. */
  promptAt: number | null;
}
/** One version's notes from the Catzoid site (`/api/dialcatz/releases`). */
export interface ReleaseNote {
  version: string;
  date: string;
  notes: string;
}
export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking'; manual: boolean }
  | { kind: 'none'; version: string; manual: boolean }
  | { kind: 'available'; version: string; current: string; size: number | null; notes: ReleaseNote[] }
  | { kind: 'downloading'; version: string; percent: number; transferred: number; total: number; bytesPerSecond: number }
  | { kind: 'verifying'; version: string }
  | { kind: 'downloaded'; version: string; onQuit: boolean }
  /** download: the site's page for this computer's build; none when there is no build for it. */
  | { kind: 'error'; message: string; manual: boolean; download?: string };

/** What Uninstall DialCatz removes (shown before anything goes). */
export interface UninstallPlan {
  items: { label: string; detail: string }[];
  /** Other Catzoid apps on this Mac (then the shared settings and AI key stay unless the user says otherwise). */
  otherApps: string[];
  /** Installed with Homebrew: the cask command to run too. */
  brew: string | null;
  /** Running from a build folder (not an installed app): nothing is moved to the Trash. */
  dev: boolean;
}

export type ReportKind = 'bug' | 'idea' | 'question';
export interface ReportDraft {
  kind: ReportKind;
  message: string;
  email?: string;
  /** Screenshots on a bug report (Catzoid #67), sent as multipart `image` parts next to the JSON. */
  shots?: ReportShot[];
  /** For Preview what is sent: how many screenshots would go (their bytes are not needed for that). */
  shotCount?: number;
}
/** A screenshot attached to a bug report (Catzoid #67): PNG or JPEG, base64, already re-encoded in the window. */
export interface ReportShot {
  type: 'image/png' | 'image/jpeg';
  data: string;
}
export interface ReportPrefs {
  /** Send crash and error reports (off until the user turns it on). */
  crashReports: boolean;
  /** Asked once after the first error while crash reports were off. */
  askCrash: boolean;
}

// ------------------------------------------------------------------ IPC surface

export interface DialCatzApi {
  appInfo(): Promise<AppInfo>;
  settings(): Promise<DialCatzSettings>;
  setSettings(patch: DialCatzSettingsPatch): Promise<DialCatzSettings>;
  /** Stores (or with '' removes) a provider's API key in the shared secret store. */
  setAiKey(provider: AiProvider, key: string): Promise<DialCatzSettings>;

  workspaces(): Promise<WorkspaceSummary[]>;
  workspace(id: string): Promise<Workspace>;
  createWorkspace(name: string): Promise<Workspace>;
  renameWorkspace(id: string, name: string): Promise<Workspace>;
  deleteWorkspace(id: string): Promise<void>;
  /** Folder workspaces (git sharing): picks a folder and opens it as a workspace (a new one when it is empty). Null: cancelled. */
  openFolderWorkspace(): Promise<Workspace | null>;
  /** Moves a personal workspace into a folder the user picks: its collections and environment names are written there. */
  useFolder(workspaceId: string): Promise<Workspace | null>;
  /** Stops writing to the folder; its files stay. */
  stopUsingFolder(workspaceId: string): Promise<Workspace>;
  /** Shows the workspace's folder in Finder / Explorer. */
  revealFolder(workspaceId: string): Promise<void>;
  /** Git for a folder workspace (phase 2): its folder's status (fetch: ask the remote first). */
  folderGitStatus(workspaceId: string, fetch?: boolean): Promise<FolderGitStatus>;
  folderGitDiff(workspaceId: string, path: string): Promise<string>;
  /** Commits this workspace's files only (never the rest of the repository). */
  folderGitCommit(workspaceId: string, message: string): Promise<FolderGitStatus>;
  folderGitPull(workspaceId: string): Promise<{ status: FolderGitStatus; merged: boolean; conflicts: boolean }>;
  folderGitPush(workspaceId: string): Promise<FolderGitStatus>;
  folderGitInit(workspaceId: string): Promise<FolderGitStatus>;
  folderGitAbortMerge(workspaceId: string): Promise<FolderGitStatus>;
  // ---- Git section (ported from DevCatz; accounts shared with the Catzoid apps). `id` is a repository's id (GitRepoEntry).
  gitState(): Promise<GitState>;
  /** Installs Git the OS's way (Apple's installer, winget, the package manager through pkexec); see main/gitinstall.ts. */
  gitInstall(): Promise<{ ok: boolean; cancelled?: boolean; opened?: boolean; message?: string; version: string | null }>;
  /** Whether a newer git is available, from where git came (winget / GitHub, the package manager, Homebrew, Software Update); kept 6 h unless `force`. */
  gitUpdateCheck(force?: boolean): Promise<{ current: string | null; latest: string | null; what: 'git' | 'Command Line Tools'; source: 'winget' | 'github' | 'apt' | 'dnf' | 'pacman' | 'zypper' | 'brew' | 'apple' | null }>;
  /** Updates git the way it came (opens the download page / Software Update where that is the way). */
  gitUpdate(): Promise<{ ok: boolean; cancelled?: boolean; opened?: boolean; message?: string; version: string | null }>;
  /** The Git section is on screen (summaries every 20 s) or not. */
  gitWatch(on: boolean): Promise<GitState>;
  /** Adds a folder the user picks (a repository, or one to start Git in); its id, or null when cancelled. */
  gitRepoAdd(): Promise<string | null>;
  /** Takes a repository off the list (its files stay). */
  gitRepoRemove(id: string): Promise<void>;
  /** Output of the repository's fetch / pull / push (newest last). */
  gitRepoLog(id: string): Promise<string[]>;
  gitRevealRepo(id: string): Promise<void>;
  /** Opens (or starts) the DialCatz workspace in the repository: its root or dialcatz/ folder. Returns the workspace id. */
  gitOpenWorkspace(id: string): Promise<string>;
  /** A folder picker for clones (null = cancelled). */
  gitPickFolder(start: string): Promise<string | null>;
  gitStatus(id: string): Promise<GitStatus | null>;
  gitInit(id: string): Promise<void>;
  gitDiff(id: string, file: string, staged: boolean): Promise<string>;
  gitStage(id: string, files: string[]): Promise<void>;
  gitUnstage(id: string, files: string[]): Promise<void>;
  /** Throws away worktree changes of these files after asking (untracked files are deleted). */
  gitDiscard(id: string, files: string[]): Promise<void>;
  gitCommit(id: string, message: string, amend: boolean): Promise<void>;
  /** fetch / pull / push (output in the repository's log, cancellable). */
  gitSync(id: string, action: GitSyncAction): Promise<void>;
  gitCancel(id: string): Promise<void>;
  /** History of the current branch, or of `ref` (another branch, for cherry-picking). */
  gitLog(id: string, search: string, skip: number, ref?: string): Promise<GitCommit[]>;
  gitShow(id: string, sha: string): Promise<string>;
  gitBranches(id: string): Promise<GitBranch[]>;
  gitBranch(id: string, action: 'create' | 'switch' | 'delete' | 'force-delete' | 'merge', name: string, from?: string): Promise<void>;
  gitStashes(id: string): Promise<GitStash[]>;
  gitStash(id: string, action: 'save' | 'apply' | 'pop' | 'drop', arg: string): Promise<void>;
  gitTags(id: string): Promise<GitTag[]>;
  gitTag(id: string, action: 'create' | 'delete' | 'push', name: string, message?: string): Promise<void>;
  /** Rebase onto a branch, or continue / skip / abort the merge, rebase or cherry-pick in progress. */
  gitOperation(id: string, action: 'rebase' | 'continue' | 'skip' | 'abort', onto?: string): Promise<void>;
  /** Squashes the branch's commits since it left `onto` into one. */
  gitSquash(id: string, onto: string, message: string): Promise<void>;
  gitCherryPick(id: string, sha: string): Promise<void>;
  gitRevert(id: string, sha: string): Promise<void>;
  gitReset(id: string, mode: 'soft' | 'mixed' | 'hard', sha: string): Promise<void>;
  /** Puts one file back to how it was in a commit (staged). */
  gitRestoreFile(id: string, file: string, sha: string): Promise<void>;
  gitOpenFile(id: string, file: string): Promise<void>;
  gitIgnoreSuggestions(id: string): Promise<string[]>;
  gitIgnoreAdd(id: string, lines: string[]): Promise<void>;
  gitignoreRead(id: string): Promise<{ exists: boolean; content: string; suggested: string }>;
  gitignoreSave(id: string, content: string): Promise<void>;
  gitSetIdentity(id: string, name: string, email: string, global: boolean): Promise<void>;
  gitAddRemote(id: string, name: string, url: string): Promise<void>;
  gitWorktrees(id: string): Promise<GitWorktree[]>;
  /** Adds a worktree in a folder the user picks: a new branch (from `from`) or an existing one. Returns its folder, or null when cancelled. */
  gitWorktreeAdd(id: string, branch: string, create: boolean, from?: string): Promise<string | null>;
  gitWorktreeRemove(id: string, path: string, force: boolean): Promise<void>;
  gitWorktreePrune(id: string): Promise<void>;
  gitPulls(id: string): Promise<GitPull[]>;
  gitCreatePull(id: string, title: string, body: string, base: string, draft: boolean): Promise<GitPull>;
  gitCheckoutPull(id: string, pull: GitPull): Promise<void>;
  gitAddAccount(kind: GitHostKind, baseUrl: string, token: string, username: string): Promise<GitAccount>;
  gitRemoveAccount(accountId: string): Promise<void>;
  gitRepos(accountId: string, search: string): Promise<GitRepo[]>;
  gitSshKeys(): Promise<GitSshKey[]>;
  gitSshGenerate(email: string): Promise<GitSshKey>;
  gitSshAddToAccount(accountId: string, keyPath: string, title: string): Promise<void>;
  /** Clones into `parent/name` and adds it to the list; resolves with the folder. */
  gitClone(url: string, parent: string, name: string, branch: string, shallow: boolean): Promise<string>;
  gitCancelClone(): Promise<void>;
  gitDismissClone(): Promise<void>;
  /** The connected (shared) accounts, without polling repositories. */
  gitAccounts(): Promise<GitAccount[]>;
  /** A new empty repository on the account. */
  gitCreateRemoteRepo(accountId: string, name: string, priv: boolean, description: string): Promise<GitRepo>;
  /** Accounts connected in DevCatz that are not shared yet (no tokens). */
  gitDevCatzAccounts(): Promise<GitAccount[]>;
  /** Brings them over (macOS asks to let DialCatz read DevCatz's key); how many came. */
  gitImportDevCatz(): Promise<number>;
  /** Connects a folder workspace's repository to a remote (origin) and fetches it. */
  folderGitConnect(workspaceId: string, url: string): Promise<{ status: FolderGitStatus; merged: boolean; conflicts: boolean }>;
  /** A new workspace kept in a folder (`parent/folderName`); the folder is made when missing. */
  createFolderWorkspace(name: string, parent: string, folderName: string): Promise<Workspace>;
  /** A team workspace's DialCatz Den admin panel (Workspaces page): deleting one happens there. */
  teamAdminUrl(workspaceId: string): Promise<string>;
  /** Windows (no menu bar): the app menu at the rail's ☰ button (window coordinates). */
  appMenu(x: number, y: number): Promise<void>;
  /** Windows: the app menu's shortcuts ("ctrl+shift+n"), which the window handles itself. */
  menuShortcuts(): Promise<string[]>;
  /** Windows: runs the app menu item with this shortcut. */
  menuKey(key: string): Promise<void>;
  /** A folder picker (null = cancelled). */
  pickFolder(title: string, start: string): Promise<string | null>;
  /** Adds or replaces items (by id). */
  saveItems(workspaceId: string, items: TreeItem[]): Promise<Workspace>;
  /** Removes items and everything under them. */
  deleteItems(workspaceId: string, ids: string[]): Promise<Workspace>;
  saveEnvironment(workspaceId: string, env: Environment): Promise<Workspace>;
  deleteEnvironment(workspaceId: string, envId: string): Promise<Workspace>;
  setActiveEnvironment(workspaceId: string, envId: string | null): Promise<Workspace>;
  saveGlobals(workspaceId: string, globals: EnvVariable[]): Promise<Workspace>;
  /** Groups, favourites and sort order of the sidebar (this computer only). */
  saveLayout(workspaceId: string, layout: SidebarLayout): Promise<Workspace>;
  /** Imports a Postman v2 collection, an OpenAPI 3 document or a DialCatz export (JSON / YAML text) as a collection. */
  importText(workspaceId: string, text: string): Promise<{ workspace: Workspace; collectionId: string; count: number; notes: string[] }>;
  /** #92: how a collection differs from its spec now (reads the file, URL, or the DevCatz / DoCatz routes). */
  specCheck(workspaceId: string, collectionId: string): Promise<SpecReview>;
  /** #92: takes the picked changes (route keys) from the spec the last specCheck read; the rest are marked as seen. */
  specApply(workspaceId: string, collectionId: string, pick: { add: string[]; update: string[]; remove: string[] }): Promise<{ workspace: Workspace; added: number; updated: number; removed: number }>;
  /** #92: the collection follows an OpenAPI file (picked now) or URL from now on; returns the first review (null: cancelled). */
  specFollow(workspaceId: string, collectionId: string, how: 'file' | 'url', url?: string): Promise<SpecReview | null>;
  /** #92: the collection stops following its spec file or URL (its requests stay as they are). */
  specUnfollow(workspaceId: string, collectionId: string): Promise<Workspace>;
  /** #92: collections whose spec file or URL changed since they last took it in. */
  specStale(workspaceId: string): Promise<string[]>;
  /** The browsers installed here and the system default (looked at again each call). */
  browsers(): Promise<BrowsersState>;
  /**
   * Import → OpenAPI in a project: the user picks a folder; its OpenAPI / Swagger files, each with the collection that
   * already follows it in this workspace (null: cancelled).
   */
  specScanFolder(workspaceId: string): Promise<{ folder: string; found: { file: string; rel: string; title: string; version: string; format: string; operations: number; collection: string | null }[] } | null>;
  /** Imports one file the last specScanFolder found, as a collection that follows it. */
  specImportFile(workspaceId: string, file: string): Promise<{ workspace: Workspace; collectionId: string; count: number }>;
  /** #94: mock servers running now. */
  mockList(): Promise<MockState[]>;
  /** #94: starts (or returns) the collection's mock server on 127.0.0.1; `port` 0 or left out: the one used last, else a free one. */
  mockStart(workspaceId: string, collectionId: string, port?: number): Promise<MockState>;
  mockStop(workspaceId: string, collectionId: string): Promise<void>;
  /**
   * #94, DevCatz's "Create mock server" (dialcatz://mock?site=&spec=): the site's spec file, and the collection that
   * already follows it in any workspace on this computer (null: none yet, the window asks before importing).
   */
  mockSiteSpec(siteId: string, spec: string, app?: string): Promise<{ site: string; file: string; found: { workspaceId: string; collectionId: string; name: string } | null }>;
  /**
   * The DevCatz pairing of each collection in a workspace (main/devcatzlink.ts): the site's name and app, and whether
   * that site is on this computer (null: not paired).
   */
  devcatzLinks(workspaceId: string): Promise<Record<string, { site: string | null; app: string; here: boolean }>>;
  /** Pairs a collection with a DevCatz site's app (siteId null: unpairs it). */
  devcatzLinkSet(workspaceId: string, collectionId: string, siteId: string | null, app: string): Promise<Workspace>;
  /** #94: imports the site's spec file as a collection that follows it. */
  mockSiteImport(workspaceId: string, siteId: string, spec: string): Promise<{ workspace: Workspace; collectionId: string }>;
  /** #94: the mock's page in DevCatz or DoCatz (devcatz:// / docatz://mocks?workspace=&collection=). */
  mockOpenIn(workspaceId: string, collectionId: string, which: 'devcatz' | 'docatz'): Promise<void>;
  /** #94, DoCatz's "Create mock server" (dialcatz://mock?docatz=&service=): the collection paired with that service anywhere on this computer. */
  mockServiceSpec(project: string, service: string): Promise<{ project: string; service: string; found: { workspaceId: string; collectionId: string; name: string } | null }>;
  /** Collections paired with a DoCatz project's service (main/docatzlink.ts). */
  docatzLinks(workspaceId: string): Promise<Record<string, { project: string | null; service: string; here: boolean }>>;
  /** Pairs a collection with a DoCatz project's service (project null: unpairs it). */
  docatzLinkSet(workspaceId: string, collectionId: string, project: string | null, service: string): Promise<Workspace>;
  /** #94: back to the environment the collection used before mockEnvironment (also done when the mock stops). */
  mockEnvironmentRestore(workspaceId: string, collectionId: string): Promise<Workspace>;
  /** #94: an environment "Mock · <collection>" whose baseUrl is the mock, made active. */
  mockEnvironment(workspaceId: string, collectionId: string): Promise<Workspace>;
  /** Picks a file and imports it like importText (null: cancelled). */
  /**
   * Picks files: one collection file goes straight in (`collection`); an export zip, several files or an environment
   * file come back as a list to pick from (`choice`, then migratePostman with its token). Null when cancelled.
   */
  importFile(workspaceId: string): Promise<{ kind: 'collection'; workspace: Workspace; collectionId: string; count: number; notes: string[] } | { kind: 'choice'; choice: PostmanChoice } | null>;
  /** Copies a collection into another workspace: a new copy (named), or replacing / merging into one of the same name. */
  copyCollection(fromWorkspaceId: string, collectionId: string, toWorkspaceId: string, mode: 'new' | 'replace' | 'merge', name: string): Promise<{ workspace: Workspace; collectionId: string }>;
  /** DevCatz: its local sites; an environment and / or a collection of routes for one of them. */
  devcatzSites(): Promise<{ installed: boolean; sites: DevCatzSite[] }>;
  /**
   * The DialCatz workspace kept in a DevCatz site's repository (`<site folder>/dialcatz`, a folder workspace for Git):
   * opened, or made when `create` (named after the site). Null when there is none and `create` is false.
   */
  devcatzWorkspace(siteId: string, create: boolean): Promise<Workspace | null>;
  /**
   * `into`, per app dir / service: the collection imported before that gets the new routes, 'all' (every one imported
   * from there) or 'new' for a new one; not given, the first one imported from there (else a new one).
   */
  devcatzImport(workspaceId: string, siteId: string, what: { environment: boolean; envVars: boolean; routes: boolean; app?: string; into?: Record<string, string> }): Promise<{ workspace: Workspace; collectionId: string | null; requests: number; source: string | null; merged: boolean }>;
  /**
   * Collections of this workspace an earlier import made from a DoCatz project / DevCatz site, with the service / app
   * dir each came from: importing again can add the new routes to them.
   */
  importedBefore(workspaceId: string, from: 'docatz' | 'devcatz', key: string): Promise<{ collectionId: string; name: string; key: string; requests: number }[]>;
  /** DoCatz: its compose projects; an environment and / or a collection of routes for one of them. */
  docatzProjects(): Promise<{ installed: boolean; engine: boolean; projects: DoCatzProject[] }>;
  /** `service` '*': every API service, a collection each; `skipped` names the ones whose routes could not be read. */
  docatzImport(workspaceId: string, project: string, what: { environment: boolean; envVars: boolean; routes: boolean; service?: string; into?: Record<string, string> }): Promise<{ workspace: Workspace; collectionId: string | null; requests: number; source: string | null; skipped: string[]; merged: boolean }>;
  /** Shows the project in DoCatz (its compose file, ready to Up; nothing runs from the link). */
  docatzOpen(project: string): Promise<void>;
  /** Postman: pick its data export (zip), a folder or JSON files and read what is in it (null when cancelled). */
  /** Hoppscotch, Insomnia, Yaak (#105, #106): picks exported files (or Yaak's folder) and reads what is in them, to pick from; migratePostman brings it. */
  appExportRead(app: 'hoppscotch' | 'insomnia' | 'yaak', how: 'files' | 'folder'): Promise<PostmanChoice | null>;
  /** Bruno (#104): picks a folder and reads the collections in it (null: cancelled). Nothing is imported yet. */
  brunoRead(): Promise<BrunoChoice | null>;
  brunoImport(workspaceId: string, token: string, collections: string[]): Promise<{ workspace: Workspace; summary: BrunoSummary }>;
  /** What changed in the Bruno folder since the import or last update. `pick`: choose the folder again. null: cancelled. */
  brunoCheck(workspaceId: string, collectionId: string, pick?: boolean): Promise<BrunoReview | null>;
  brunoApply(workspaceId: string, collectionId: string, pick: { add: string[]; update: string[]; remove: string[]; environments: boolean }): Promise<{ workspace: Workspace; added: number; updated: number; removed: number }>;
  /** The collection no longer belongs to a Bruno folder; its requests stay. */
  brunoUnlink(workspaceId: string, collectionId: string): Promise<Workspace>;
  postmanReadExport(how: 'files' | 'folder'): Promise<PostmanChoice | null>;
  /** Brings the picked collections, environments and globals of the export read last into the workspace. */
  migratePostman(workspaceId: string, token: string, pick: PostmanPick): Promise<{ workspace: Workspace; summary: PostmanSummary }>;
  /** Postman with an API key (no export): whose key it is and the workspaces it sees. The key is not stored. */
  postmanWorkspaces(key: string): Promise<{ user: string; workspaces: { id: string; name: string; type: string }[] }>;
  /** The collections and environments in the chosen Postman workspaces (names only), to pick from. */
  postmanContents(key: string, postmanWorkspaceIds: string[]): Promise<PostmanChoice>;
  /** Moves the picked collections, environments (and globals) of those workspaces here (progress on onPostmanProgress). */
  migratePostmanApi(workspaceId: string, key: string, postmanWorkspaceIds: string[], pick: PostmanPick): Promise<{ workspace: Workspace; summary: PostmanSummary }>;
  /** Saves a collection as a DialCatz file (`.dialcatz_collection.json`) or a Postman v2.1 collection (false: cancelled). */
  /** 'openapi' (#95): an OpenAPI 3 YAML document made from the collection's requests. */
  exportCollection(workspaceId: string, collectionId: string, format?: ExportFormat | 'openapi'): Promise<boolean>;
  /** Run in CI (#103): what a workflow for the collection needs, worked out from it and its environment. */
  ciPlan(workspaceId: string, collectionId: string): Promise<CiPlan>;
  /** Writes the workflow into the collection's repository (one the user picks when the workspace is not in one). null: cancelled. */
  ciSave(workspaceId: string, collectionId: string, setup: CiSetup, options?: { overwrite?: boolean; literals?: boolean }): Promise<CiSaved | null>;

  /** Sends a request in its wire form (variables, auth and body already resolved by the window: shared/request.ts). */
  send(wire: WireRequest, token: string, options?: SendOptions): Promise<SendResult>;
  /** AI (Settings → AI): models of a provider, a test call, and DialCatz's features. A token lets a request be stopped. */
  aiModels(provider: AiProvider): Promise<string[]>;
  aiTest(): Promise<string>;
  aiAsk(prompt: string, history: AiTurn[], context: AskContext, token: string): Promise<AskAnswer>;
  aiExplain(wire: { method: string; url: string; headers: [string, string][] }, response: { status: number; statusText: string; headers: [string, string][]; body: string; time: number }, token: string): Promise<ExplainAnswer>;
  aiTests(wire: { method: string; url: string }, response: { status: number; headers: [string, string][]; body: string; time: number }, current: string, token: string): Promise<string>;
  aiBody(request: { method: string; url: string; bodyMode: string; body: string }, instruction: string, token: string): Promise<{ mode: 'json' | 'text' | 'xml' | 'form'; body: string; fields: { key: string; value: string }[] }>;
  aiCancel(token: string): Promise<void>;
  /** Picks a file to send (multipart field or binary body); only picked files can be sent. */
  pickFile(title: string): Promise<string | null>;
  /** The runner's data file (CSV with a header row, or a JSON array): one row per iteration. null: cancelled. */
  pickDataFile(): Promise<{ name: string; rows: Record<string, string>[]; columns: string[] } | null>;
  /** Saves text through a save dialog (runner results). false: cancelled. */
  saveText(suggestedName: string, text: string): Promise<boolean>;
  cancel(token: string): Promise<void>;
  /** WebSocket tabs: connect (handshake headers + subprotocols), send a text message, close. Events: onWs. */
  /** #98: what a gRPC server offers (reflection, or the .proto files given). */
  grpcDescribe(url: string, options: { protoFiles?: string[]; insecure?: boolean; metadata?: [string, string][] }): Promise<{ services: GrpcServiceInfo[]; source: 'reflection' | 'files' }>;
  /** #98: the user picks .proto files (null: cancelled). */
  grpcPickProto(): Promise<string[] | null>;
  /** #98: one gRPC call; the answer comes back as a response (JSON body, metadata and trailers as headers). */
  grpcCall(request: { url: string; service: string; method: string; message: string; metadata: [string, string][]; protoFiles?: string[]; insecure?: boolean }, token: string): Promise<SendResult>;
  wsConnect(token: string, url: string, headers: [string, string][], protocols: string[], options?: { socketIo?: boolean; pusher?: boolean }): Promise<void>;
  /** `event` (Socket.IO): the event name; data is then its args (a JSON list, other JSON, or text). Pusher: a client event on `channel`. */
  wsSend(token: string, data: string, event?: string, channel?: string): Promise<void>;
  /** #99: joins or leaves a channel on a Pusher connection (private / presence signed with `secret`). */
  wsPusherChannel(token: string, action: 'subscribe' | 'unsubscribe', channel: string, options?: { secret?: string; userId?: string }): Promise<void>;
  /** OAuth 2.0 (#100), settings with their variables filled (resolveOAuth). What is kept for them, never the token. */
  oauthStatus(settings: OAuthSettings): Promise<OAuthStatus>;
  /**
   * A token to send with now: the kept one while it lasts, else renewed or asked again. `interactive` may open the
   * browser for a sign-in (authorization code); `fresh` never uses the kept one.
   */
  oauthToken(settings: OAuthSettings, options?: { interactive?: boolean; fresh?: boolean; insecure?: boolean }): Promise<{ token: string; status: OAuthStatus }>;
  /** Forgets the kept token. */
  oauthClear(settings: OAuthSettings): Promise<void>;
  /** Stops a sign-in that waits for the browser. */
  oauthCancel(): Promise<void>;
  /** Client certificates (mutual TLS): the list, add or change one (its files are checked), remove one, pick a file. */
  clientCerts(): Promise<ClientCert[]>;
  clientCertSave(cert: ClientCertInput): Promise<ClientCert[]>;
  clientCertRemove(id: string): Promise<ClientCert[]>;
  clientCertPick(what: 'cert' | 'key' | 'pfx'): Promise<string | null>;
  /** OpenID Connect discovery: the provider's addresses from its issuer (or its .well-known address). */
  oauthDiscover(issuer: string, options?: { insecure?: boolean }): Promise<OAuthDiscovery>;
  wsClose(token: string): Promise<void>;
  /** Saves the last response body to a file. */
  saveResponse(token: string, suggestedName: string): Promise<boolean>;

  history(): Promise<HistoryEntry[]>;
  addHistory(entry: HistoryEntry): Promise<void>;
  clearHistory(): Promise<void>;

  servers(): Promise<ServerConnection[]>;
  /** Checks a server's health before connecting (address shown to the user first). */
  probeServer(url: string): Promise<{ ok: boolean; name?: string; version?: string; error?: string }>;
  /** Connects with a pasted token (fallback). */
  connectWithToken(url: string, token: string): Promise<ServerConnection>;
  /** Connects with a one-time invite code (from a dialcatz://connect link). */
  connectWithCode(url: string, code: string, device: string): Promise<ServerConnection>;
  refreshServer(id: string): Promise<ServerConnection>;
  disconnectServer(id: string): Promise<void>;
  /** Shows or hides one of a server's workspaces in the app. */
  subscribeWorkspace(serverId: string, workspaceId: string, on: boolean): Promise<ServerConnection>;
  /** Tells the team which request this app has open (team workspaces; null: none). */
  setPresence(workspaceId: string, itemId: string | null): Promise<void>;
  presence(workspaceId: string): Promise<PresenceEntry[]>;
  /** Pull, then push the workspace's local changes. */
  syncWorkspace(workspaceId: string): Promise<Workspace>;
  /** A sync conflict: 'mine' sends my version over theirs, 'theirs' drops the note. */
  resolveConflict(workspaceId: string, itemId: string, keep: 'mine' | 'theirs'): Promise<Workspace>;

  openUrl(url: string): Promise<void>;
  /** Saves an environment as a DialCatz (or Postman) environment file; false when cancelled. */
  exportEnvironment(workspaceId: string, envId: string, options: { values: boolean; secrets: boolean; format: ExportFormat }): Promise<boolean>;
  /**
   * Export all: every collection, environment and the globals of a workspace in one zip, in DialCatz's or Postman's
   * format (Postman's data-export layout). Variable values optional, secret values only when asked; false: cancelled.
   */
  exportWorkspace(workspaceId: string, options: { values: boolean; secrets: boolean; format: ExportFormat }): Promise<{ collections: number; environments: number } | false>;
  /** Picks Postman / DialCatz environment files (or a Postman export zip) and adds their environments; null when cancelled. */
  importEnvironments(workspaceId: string): Promise<{ workspace: Workspace; names: string[]; skipped: string[] } | null>;
  /** DBCatz on this computer, and the connections it shares (with a DBCatz that writes bridge.json). */
  dbcatzInfo(): Promise<{ installed: boolean; bridge: boolean; connections: DbCatzConnection[] }>;
  /** Opens a table in DBCatz (dbcatz://open…). */
  dbcatzOpen(target: DbCatzTarget): Promise<void>;
  /** Remembers where "Check in DBCatz" looks: the collection's database and the request's table (this computer only). */
  saveDbTarget(workspaceId: string, collectionId: string, database: { conn: string; db: string }, requestId: string | null, table: string | null): Promise<Workspace>;
  copyText(text: string): Promise<void>;
  hostName(): Promise<string>;

  updateState(): Promise<UpdateState>;
  updateCheck(): Promise<UpdateState>;
  /** Fetches the release notes again when they are missing (What's New opened). */
  updateNotes(): Promise<void>;
  updateDownload(): Promise<void>;
  updateCancel(): Promise<void>;
  updateInstall(when: 'now' | 'quit'): Promise<void>;
  updateSkip(version: string): Promise<void>;
  updatePrefs(): Promise<UpdatePrefs>;
  setUpdatePrefs(patch: Partial<Pick<UpdatePrefs, 'auto' | 'channel' | 'notify' | 'dialog' | 'promptAt'>>): Promise<UpdatePrefs>;
  /** Rate DialCatz 1–5 with an optional review (Catzoid #96); queued when offline. */
  ratingSend(rating: number, text: string | null): Promise<{ sent: boolean; queued: boolean }>;
  /** Reads this install's review again from the site (the team's reply, the status). */
  ratingRefresh(): Promise<void>;
  /** "How did you hear about DialCatz?" (Catzoid #101): the answers to offer (the site's list, else a bundled copy). */
  heardSources(): Promise<HeardSource[]>;
  /** The other Catzoid apps installed here (devcatz, dbcatz, docatz): "Another Catzoid app" shows only with one. */
  heardSiblings(): Promise<string[]>;
  /** Exactly what answering sends, as JSON (Preview what is sent). */
  heardPreview(source: string, detail: string | null): Promise<string>;
  /** Sends the answer (detail: the Other text, or the Catzoid app's id); queued when offline. */
  heardSend(source: string, detail: string | null): Promise<{ sent: boolean; queued: boolean }>;
  /** What closing the window would stop (a collection run), or null: closing then asks first (Catzoid #95). */
  setCloseGuard(text: string | null): Promise<void>;
  uninstallPlan(): Promise<UninstallPlan>;
  uninstall(removeShared: boolean): Promise<void>;
  reportPreview(draft: ReportDraft): Promise<string>;
  reportSend(draft: ReportDraft): Promise<{ queued: boolean }>;
  /** The window as a PNG (base64), for "Capture this window" in Report a Bug (the dialog hides itself first). */
  captureWindow(): Promise<string>;
  reportError(message: string, stack: string): Promise<void>;
  reportPrefs(): Promise<ReportPrefs>;
  setReportPrefs(patch: Partial<ReportPrefs>): Promise<ReportPrefs>;

  // ---- Settings → MCatzP. Never tools: a client does not approve, install or reach for itself.
  mcatzpActivity(): Promise<McatzpActivity[]>;
  mcatzpClearActivity(): Promise<void>;
  /** Forgets the client and closes every connection (a new token), so it has to ask again. */
  mcatzpRevoke(name: string): Promise<void>;
  /** The program on this computer; `askSite` false answers at once, without the site's latest version. */
  mcatzpSetup(askSite?: boolean): Promise<McatzpSetup>;
  /** The MCatzP version to update to, for the badges in Settings; null when up to date. */
  mcatzpUpdate(): Promise<string | null>;
  /** Progress on onMcatzpInstalling. */
  mcatzpInstall(): Promise<McatzpSetup>;
  /** Takes MCatzP out of every assistant and removes the copy a Catzoid app installed; turns this app's switch off. */
  mcatzpUninstall(): Promise<McatzpUninstallResult>;
  mcatzpInstallCancel(): Promise<void>;
  /** Where each client is approved, across the Catzoid apps. */
  mcatzpApprovals(): Promise<McatzpApproval[]>;
  mcatzpTargets(): Promise<McatzpTarget[]>;
  mcatzpAddToClient(id: McatzpTarget['id']): Promise<McatzpTarget[]>;
  mcatzpRemoveFromClient(id: McatzpTarget['id']): Promise<McatzpTarget[]>;
  /** A question waiting for the user, for a window that just opened. */
  mcatzpPending(): Promise<McatzpAsk | null>;
  mcatzpAnswer(id: string, answer: 'deny' | 'once' | 'session', typed?: string): Promise<void>;
  /** The window's answer to onMcatzpRead. */
  mcatzpWindowReply(id: string, data: unknown): Promise<void>;
}

export const API_METHODS = [
  'appInfo', 'settings', 'setSettings', 'setAiKey',
  'workspaces', 'workspace', 'createWorkspace', 'renameWorkspace', 'deleteWorkspace', 'openFolderWorkspace', 'useFolder', 'stopUsingFolder', 'revealFolder', 'folderGitStatus', 'folderGitDiff', 'folderGitCommit', 'folderGitPull', 'folderGitPush', 'folderGitInit', 'folderGitAbortMerge',
  'gitState', 'gitInstall', 'gitUpdateCheck', 'gitUpdate', 'gitWatch', 'gitRepoAdd', 'gitRepoRemove', 'gitRepoLog', 'gitRevealRepo', 'gitOpenWorkspace', 'gitPickFolder', 'gitStatus', 'gitInit', 'gitDiff', 'gitStage', 'gitUnstage', 'gitDiscard', 'gitCommit', 'gitSync', 'gitCancel', 'gitLog', 'gitShow', 'gitBranches', 'gitBranch', 'gitStashes', 'gitStash', 'gitTags', 'gitTag', 'gitOperation', 'gitSquash', 'gitCherryPick', 'gitRevert', 'gitReset', 'gitRestoreFile', 'gitOpenFile', 'gitIgnoreSuggestions', 'gitIgnoreAdd', 'gitignoreRead', 'gitignoreSave', 'gitSetIdentity', 'gitAddRemote', 'gitWorktrees', 'gitWorktreeAdd', 'gitWorktreeRemove', 'gitWorktreePrune', 'gitPulls', 'gitCreatePull', 'gitCheckoutPull', 'gitAddAccount', 'gitRemoveAccount', 'gitRepos', 'gitSshKeys', 'gitSshGenerate', 'gitSshAddToAccount', 'gitClone', 'gitCancelClone', 'gitDismissClone', 'gitAccounts', 'gitCreateRemoteRepo', 'gitDevCatzAccounts', 'gitImportDevCatz', 'folderGitConnect', 'createFolderWorkspace', 'pickFolder', 'teamAdminUrl', 'appMenu', 'menuShortcuts', 'menuKey',
  'saveItems', 'deleteItems',
  'saveEnvironment', 'deleteEnvironment', 'setActiveEnvironment', 'saveGlobals', 'saveLayout', 'importText', 'importFile', 'specCheck', 'specApply', 'specFollow', 'specUnfollow', 'specStale', 'browsers', 'specScanFolder', 'specImportFile', 'mockList', 'mockEnvironmentRestore', 'mockStart', 'mockStop', 'mockEnvironment', 'mockSiteSpec', 'mockSiteImport', 'devcatzLinks', 'devcatzLinkSet', 'mockOpenIn', 'mockServiceSpec', 'docatzLinks', 'docatzLinkSet', 'copyCollection', 'devcatzSites', 'devcatzWorkspace', 'devcatzImport', 'importedBefore', 'docatzProjects', 'docatzImport', 'docatzOpen', 'appExportRead', 'brunoRead', 'brunoImport', 'brunoCheck', 'brunoApply', 'brunoUnlink', 'postmanReadExport', 'migratePostman', 'postmanWorkspaces', 'postmanContents', 'migratePostmanApi', 'exportCollection', 'ciPlan', 'ciSave',
  'aiModels', 'aiTest', 'aiAsk', 'aiExplain', 'aiTests', 'aiBody', 'aiCancel',
  'send', 'grpcDescribe', 'grpcPickProto', 'grpcCall', 'pickFile', 'pickDataFile', 'saveText', 'cancel', 'wsConnect', 'wsSend', 'wsPusherChannel', 'wsClose', 'oauthStatus', 'oauthToken', 'oauthClear', 'oauthCancel', 'oauthDiscover', 'clientCerts', 'clientCertSave', 'clientCertRemove', 'clientCertPick', 'saveResponse', 'history', 'addHistory', 'clearHistory',
  'servers', 'probeServer', 'connectWithToken', 'connectWithCode', 'refreshServer', 'disconnectServer', 'subscribeWorkspace', 'setPresence', 'presence', 'syncWorkspace', 'resolveConflict',
  'openUrl', 'exportWorkspace', 'exportEnvironment', 'importEnvironments', 'dbcatzInfo', 'dbcatzOpen', 'saveDbTarget', 'copyText', 'hostName',
  'updateState', 'updateCheck', 'updateNotes', 'updateDownload', 'updateCancel', 'updateInstall', 'updateSkip', 'updatePrefs', 'setUpdatePrefs', 'ratingSend', 'ratingRefresh', 'heardSources', 'heardSiblings', 'heardPreview', 'heardSend', 'setCloseGuard',
  'uninstallPlan', 'uninstall', 'reportPreview', 'reportSend', 'captureWindow', 'reportError', 'reportPrefs', 'setReportPrefs', 'mcatzpActivity', 'mcatzpClearActivity', 'mcatzpRevoke', 'mcatzpSetup', 'mcatzpUpdate', 'mcatzpInstall', 'mcatzpUninstall', 'mcatzpInstallCancel', 'mcatzpApprovals', 'mcatzpTargets', 'mcatzpAddToClient', 'mcatzpRemoveFromClient', 'mcatzpPending', 'mcatzpAnswer', 'mcatzpWindowReply',
] as const satisfies readonly (keyof DialCatzApi)[];

// ------------------------------------------------------------------ helpers used on both sides

export const emptyBody = (): RequestBody => ({ mode: 'none', raw: '', fields: [] });
export const newRequest = (): RequestSpec => ({ method: 'GET', url: '', params: [], headers: [], body: emptyBody(), auth: { mode: 'inherit' } });

export function uid(prefix = ''): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return prefix + Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
}
